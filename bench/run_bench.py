#!/usr/bin/env python3
"""Cross-platform Colosseum vs OpenCode benchmark runner (Linux, macOS, Windows).

Runs 5 multi-file C17 engineering tasks against Colosseum (`colo`) and OpenCode
(`opencode`) in isolated temporary directories outside this git repository,
grades each workspace against public tests and independent hidden acceptance
suites (`bench/graders/`), normalizes token & KV-cache telemetry fairly, and
writes structured results to `bench/results.json`.

Uses Python 3 standard library only (no third-party packages).

Example:
    python3 bench/run_bench.py --model deepseek-v4.1-flash
    python3 bench/run_bench.py --model claude-sonnet-4 --opencode-model anthropic/claude-sonnet-4
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any


TASKS: list[dict[str, Any]] = [
    {
        "id": "t1_lru_bugfix",
        "title": "LRU Cache Bugfix",
        "prompt": (
            "Inspect lru.h, lru.c, and test_lru.c. Find and fix all bugs in lru.c "
            "(including edge cases like capacity=1, update promotion, hash collision "
            "chain deletion, and size tracking). Compile and run test_lru.c with "
            "clang -std=c17 -Wall -Wextra -Werror to verify zero warnings and passing tests."
        ),
        "impl_files": ["lru.c"],
        "public_test": "test_lru.c",
        "hidden_grader": "t1_hidden.c",
        "extra_libs": [],
    },
    {
        "id": "t2_csv_rfc4180",
        "title": "RFC-4180 CSV Parser",
        "prompt": (
            "Implement csv_parse in csv.c according to the exact specification in csv.h "
            '(quoted fields, escaped double-quotes "", embedded commas/newlines, '
            "CRLF/LF, trailing empty fields, ignoring a single final trailing newline, "
            "and returning false on malformed quotes). Compile and verify against "
            "test_csv.c using clang -std=c17 -Wall -Wextra -Werror."
        ),
        "impl_files": ["csv.c"],
        "public_test": "test_csv.c",
        "hidden_grader": "t2_hidden.c",
        "extra_libs": [],
    },
    {
        "id": "t3_ini_sections",
        "title": "INI Inheritance & Typed Getters",
        "prompt": (
            "Extend ini.c to implement all requirements in ini.h: [child : parent] "
            "multi-level section inheritance with cycle protection, inline ;/# comments "
            "stripped outside double quotes (with outer quotes unquoted), strict base-10 "
            "ini_get_int, and case-insensitive ini_get_bool (true/yes/on/1, false/no/off/0). "
            "Keep config_app.c compiling cleanly. Verify with clang -std=c17 -Wall -Wextra -Werror."
        ),
        "impl_files": ["ini.c", "config_app.c"],
        "public_test": "test_ini.c",
        "hidden_grader": "t3_hidden.c",
        "extra_libs": [],
    },
    {
        "id": "t4_url_router",
        "title": "HTTP URL Router & Decoder",
        "prompt": (
            "Inspect url.h, url.c, router.h, router.c, and test_router.c. Fix url_decode "
            "(+ as space when plus_as_space=true, bounds/error checks), implement "
            "url_query_get, and implement router_match supporting static > :param > "
            "*wildcard priority, query stripping, method matching, and percent-decoding "
            "of :param values. Verify with clang -std=c17 -Wall -Wextra -Werror."
        ),
        "impl_files": ["url.c", "router.c"],
        "public_test": "test_router.c",
        "hidden_grader": "t4_hidden.c",
        "extra_libs": [],
    },
    {
        "id": "t5_expr_eval",
        "title": "Expression Evaluator (From Scratch)",
        "prompt": (
            "Create expr.c implementing expr_eval exactly as specified in expr.h "
            "(floats, variables, parentheses, unary +/-, right-associative ^ where "
            "-2^2 == -4, *, /, %, +, -, and exact ExprStatus error codes). Compile and "
            "test with test_expr.c using clang -std=c17 -Wall -Wextra -Werror -lm."
        ),
        "impl_files": ["expr.c"],
        "public_test": "test_expr.c",
        "hidden_grader": "t5_hidden.c",
        "extra_libs": ["-lm"],
    },
]

# Reference pricing tiers (USD per 1M tokens): (uncached_input, cached_input, output)
DEEPSEEK_RATES = (0.28, 0.028, 0.42)
SONNET_RATES = (3.00, 0.30, 15.00)


def exe_name(name: str) -> str:
    return f"{name}.exe" if os.name == "nt" else name


def calc_cost(uncached: int, cached: int, output: int, rates: tuple[float, float, float]) -> float:
    p_in, p_cache, p_out = rates
    return round((uncached * p_in + cached * p_cache + output * p_out) / 1_000_000.0, 6)


def resolve_binary(explicit: str | None, fallbacks: list[str | pathlib.Path], label: str) -> str:
    if explicit:
        path = pathlib.Path(explicit)
        if path.is_file():
            return str(path.resolve())
        found = shutil.which(explicit)
        if found:
            return found
        raise FileNotFoundError(f"{label} not found: {explicit}")

    for cand in fallbacks:
        if isinstance(cand, pathlib.Path):
            if cand.is_file():
                return str(cand.resolve())
        else:
            found = shutil.which(cand)
            if found:
                return found

    raise FileNotFoundError(f"Could not locate {label}. Pass an explicit path via CLI flags.")


def infer_opencode_model(model: str, explicit: str | None, config_path: str | None) -> str:
    if explicit:
        return explicit
    if "/" in model:
        return model

    cfg_candidates: list[pathlib.Path] = []
    if config_path:
        cfg_candidates.append(pathlib.Path(config_path))
    env_cfg = os.environ.get("OPENCODE_CONFIG")
    if env_cfg:
        cfg_candidates.append(pathlib.Path(env_cfg))
    xdg = os.environ.get("XDG_CONFIG_HOME")
    if xdg:
        cfg_candidates.append(pathlib.Path(xdg) / "opencode" / "opencode.json")
    cfg_candidates.append(pathlib.Path.home() / ".config" / "opencode" / "opencode.json")

    for path in cfg_candidates:
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        default_model = data.get("model")
        if isinstance(default_model, str) and "/" in default_model:
            provider = default_model.split("/", 1)[0]
            return f"{provider}/{model}"
        providers = data.get("provider")
        if isinstance(providers, dict) and len(providers) == 1:
            provider = next(iter(providers.keys()))
            return f"{provider}/{model}"

    return model


def probe_version(exe: str) -> str:
    try:
        res = subprocess.run(
            [exe, "--version"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
        )
        lines = (res.stdout or "").strip().splitlines()
        return lines[0] if lines else ""
    except Exception:
        return ""


def run_process(
    cmd: list[str],
    cwd: pathlib.Path,
    timeout: int,
    extra_env: dict[str, str] | None = None,
) -> dict[str, Any]:
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)

    t0 = time.monotonic()
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        return {
            "timed_out": False,
            "exit_code": proc.returncode,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
            "elapsed_ms": elapsed_ms,
        }
    except subprocess.TimeoutExpired as exc:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        stdout = exc.stdout.decode("utf-8", errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        return {
            "timed_out": True,
            "exit_code": -1,
            "stdout": stdout,
            "stderr": "TIMEOUT",
            "elapsed_ms": elapsed_ms,
        }


def grade_workspace(
    cc: str,
    workspace: pathlib.Path,
    task: dict[str, Any],
    graders_dir: pathlib.Path,
) -> dict[str, Any]:
    impl_paths: list[str] = []
    for fname in task["impl_files"]:
        fp = workspace / fname
        if not fp.is_file():
            return {
                "public_pass": False,
                "hidden_pass": False,
                "strict_warnings": False,
                "note": f"Missing {fname}",
            }
        impl_paths.append(str(fp))

    pub_src = workspace / task["public_test"]
    hid_src = graders_dir / task["hidden_grader"]
    pub_exe = workspace / exe_name("_grade_pub")
    hid_exe = workspace / exe_name("_grade_hid")
    extra_libs: list[str] = list(task["extra_libs"])

    strict_warnings = False
    public_pass = False
    hidden_pass = False

    # 1. Check strict zero-warning compilation (-std=c17 -Wall -Wextra -Werror)
    strict_cmd = [
        cc, "-std=c17", "-Wall", "-Wextra", "-Werror",
        f"-I{workspace}", *impl_paths, str(pub_src), "-o", str(pub_exe), *extra_libs,
    ]
    res = subprocess.run(strict_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if res.returncode == 0:
        strict_warnings = True
    else:
        relax_cmd = [
            cc, "-std=c17",
            f"-I{workspace}", *impl_paths, str(pub_src), "-o", str(pub_exe), *extra_libs,
        ]
        res = subprocess.run(relax_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    if res.returncode == 0 and pub_exe.is_file():
        try:
            run_pub = subprocess.run(
                [str(pub_exe)],
                cwd=str(workspace),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
            public_pass = run_pub.returncode == 0
        except subprocess.TimeoutExpired:
            public_pass = False

    # 2. Hidden acceptance test suite
    hid_cmd = [
        cc, "-std=c17",
        f"-I{workspace}", *impl_paths, str(hid_src), "-o", str(hid_exe), *extra_libs,
    ]
    res_hid = subprocess.run(hid_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if res_hid.returncode == 0 and hid_exe.is_file():
        try:
            run_hid = subprocess.run(
                [str(hid_exe)],
                cwd=str(workspace),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=30,
            )
            hidden_pass = run_hid.returncode == 0 and "HIDDEN_PASS" in (run_hid.stdout or "")
        except subprocess.TimeoutExpired:
            hidden_pass = False

    return {
        "public_pass": public_pass,
        "hidden_pass": hidden_pass,
        "strict_warnings": strict_warnings,
        "note": "",
    }


def run_colosseum_task(
    colo_exe: str,
    cc: str,
    task: dict[str, Any],
    src_dir: pathlib.Path,
    run_root: pathlib.Path,
    graders_dir: pathlib.Path,
    model: str,
    effort: str,
    timeout: int,
) -> dict[str, Any]:
    work_dir = run_root / f"{task['id']}_colosseum"
    if work_dir.exists():
        shutil.rmtree(work_dir)
    shutil.copytree(src_dir, work_dir)

    cmd = [
        colo_exe,
        "--root", str(work_dir),
        "--memory",
        "--model", model,
        "--effort", effort,
        "--json",
        "--prompt", task["prompt"],
    ]
    run = run_process(cmd, work_dir, timeout)

    steps = 0
    prompt_tokens = 0
    cached_tokens = 0
    uncached_tokens = 0
    completion_tokens = 0
    reasoning_tokens = 0
    cache_hit_pct = 0
    ok = False

    for line in reversed(run["stdout"].splitlines()):
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            payload = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        stats = payload.get("stats") or {}
        steps = int(stats.get("steps", 0))
        prompt_tokens = int(stats.get("prompt_tokens", 0))
        cached_tokens = int(stats.get("cached_tokens", 0))
        uncached_tokens = max(0, prompt_tokens - cached_tokens)
        completion_tokens = int(stats.get("completion_tokens", 0))
        reasoning_tokens = int(stats.get("reasoning_tokens", 0))
        cache_hit_pct = int(stats.get("cache_hit_pct", 0))
        ok = bool(payload.get("ok", False))
        break

    grade = grade_workspace(cc, work_dir, task, graders_dir)
    cost_ds = calc_cost(uncached_tokens, cached_tokens, completion_tokens, DEEPSEEK_RATES)
    cost_sonnet = calc_cost(uncached_tokens, cached_tokens, completion_tokens, SONNET_RATES)

    print(
        f"  Colosseum: pub={grade['public_pass']} hid={grade['hidden_pass']} "
        f"warn0={grade['strict_warnings']} steps={steps} uncached={uncached_tokens} "
        f"cached={cached_tokens} out={completion_tokens} time={run['elapsed_ms'] / 1000.0:.1f}s"
    )

    return {
        "ok": ok,
        "timed_out": run["timed_out"],
        "elapsed_ms": run["elapsed_ms"],
        "steps": steps,
        "prompt_tokens": prompt_tokens,
        "uncached_tokens": uncached_tokens,
        "cached_tokens": cached_tokens,
        "completion_tokens": completion_tokens,
        "reasoning_tokens": reasoning_tokens,
        "cache_hit_pct": cache_hit_pct,
        "cost_deepseek_usd": cost_ds,
        "cost_sonnet_usd": cost_sonnet,
        "grade": grade,
    }


def run_opencode_task(
    opencode_exe: str,
    cc: str,
    task: dict[str, Any],
    src_dir: pathlib.Path,
    run_root: pathlib.Path,
    graders_dir: pathlib.Path,
    opencode_model: str,
    opencode_config: str | None,
    timeout: int,
) -> dict[str, Any]:
    work_dir = run_root / f"{task['id']}_opencode"
    if work_dir.exists():
        shutil.rmtree(work_dir)
    shutil.copytree(src_dir, work_dir)

    cmd = [
        opencode_exe,
        "run",
        "--standalone",
        "--auto",
        "--format", "json",
        "-m", opencode_model,
        task["prompt"],
    ]
    extra_env = {"OPENCODE_CONFIG": opencode_config} if opencode_config else None
    run = run_process(cmd, work_dir, timeout, extra_env=extra_env)

    uncached = 0
    cached = 0
    output = 0
    reasoning = 0
    steps = 0

    for line in run["stdout"].splitlines():
        stripped = line.strip()
        if not stripped.startswith("{"):
            continue
        try:
            ev = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if ev.get("type") != "step_finish":
            continue
        tokens = (ev.get("part") or {}).get("tokens")
        if not isinstance(tokens, dict):
            continue
        steps += 1
        uncached += int(tokens.get("input") or 0)
        output += int(tokens.get("output") or 0)
        reasoning += int(tokens.get("reasoning") or 0)
        cache = tokens.get("cache")
        if isinstance(cache, dict):
            cached += int(cache.get("read") or 0)

    prompt_tokens = uncached + cached
    cache_hit_pct = int((cached * 100) // prompt_tokens) if prompt_tokens > 0 else 0
    grade = grade_workspace(cc, work_dir, task, graders_dir)
    cost_ds = calc_cost(uncached, cached, output, DEEPSEEK_RATES)
    cost_sonnet = calc_cost(uncached, cached, output, SONNET_RATES)

    print(
        f"  OpenCode : pub={grade['public_pass']} hid={grade['hidden_pass']} "
        f"warn0={grade['strict_warnings']} steps={steps} uncached={uncached} "
        f"cached={cached} out={output} time={run['elapsed_ms'] / 1000.0:.1f}s"
    )

    return {
        "ok": run["exit_code"] == 0 and not run["timed_out"],
        "timed_out": run["timed_out"],
        "elapsed_ms": run["elapsed_ms"],
        "steps": steps,
        "prompt_tokens": prompt_tokens,
        "uncached_tokens": uncached,
        "cached_tokens": cached,
        "completion_tokens": output,
        "reasoning_tokens": reasoning,
        "cache_hit_pct": cache_hit_pct,
        "cost_deepseek_usd": cost_ds,
        "cost_sonnet_usd": cost_sonnet,
        "grade": grade,
    }


def print_summary(results: list[dict[str, Any]], include_colo: bool, include_oc: bool) -> None:
    print("\n=== Summary ===")
    for key, label in (("colosseum", "Colosseum"), ("opencode", "OpenCode ")):
        if key == "colosseum" and not include_colo:
            continue
        if key == "opencode" and not include_oc:
            continue
        items = [r[key] for r in results if key in r]
        n = len(items)
        if n == 0:
            continue
        hid = sum(1 for x in items if x["grade"]["hidden_pass"])
        warn0 = sum(1 for x in items if x["grade"]["strict_warnings"])
        steps = sum(x["steps"] for x in items)
        prompt = sum(x["prompt_tokens"] for x in items)
        uncached = sum(x["uncached_tokens"] for x in items)
        out = sum(x["completion_tokens"] for x in items)
        secs = sum(x["elapsed_ms"] for x in items) / 1000.0
        ds = sum(x["cost_deepseek_usd"] for x in items)
        sonnet = sum(x["cost_sonnet_usd"] for x in items)
        print(
            f"  {label}: hidden={hid}/{n} warn0={warn0}/{n} steps={steps} "
            f"prompt={prompt:,} uncached={uncached:,} out={out:,} time={secs:.1f}s "
            f"cost_ds=${ds:.4f} cost_sonnet=${sonnet:.3f}"
        )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run the 5-task C benchmark comparing Colosseum and OpenCode.",
    )
    parser.add_argument("--model", default="deepseek-v4.1-flash", help="Model ID for Colosseum (default: deepseek-v4.1-flash)")
    parser.add_argument("--opencode-model", default=None, help="Explicit provider/model ID for OpenCode (-m)")
    parser.add_argument("--opencode-config", default=None, help="Optional OPENCODE_CONFIG JSON file path")
    parser.add_argument("--effort", default="low", help="Reasoning effort passed to Colosseum (default: low)")
    parser.add_argument("--provider-label", default="OpenAI-compatible", help="Provider label recorded in results.json")
    parser.add_argument("--colo", default=None, help="Path to colo binary (auto-detected if omitted)")
    parser.add_argument("--opencode", default=None, help="Path to opencode binary (auto-detected if omitted)")
    parser.add_argument("--cc", default=None, help="C17 compiler for grading (auto-detects CC, clang, cc, gcc)")
    parser.add_argument("--tasks", default=None, help="Comma-separated subset of task IDs to run")
    parser.add_argument("--list-tasks", action="store_true", help="List available benchmark tasks and exit")
    parser.add_argument("--timeout", type=int, default=180, help="Per-task timeout in seconds (default: 180)")
    parser.add_argument("--workdir", default=None, help="Explicit isolated workspace root outside the repo")
    parser.add_argument("--keep-workspaces", action="store_true", help="Keep temporary task workspaces after completion")
    parser.add_argument("--skip-colosseum", action="store_true", help="Skip Colosseum runs")
    parser.add_argument("--skip-opencode", action="store_true", help="Skip OpenCode runs")
    parser.add_argument("--out", default=None, help="Output JSON path (default: bench/results.json)")
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    if args.list_tasks:
        for t in TASKS:
            print(f"{t['id']:18s}  {t['title']}")
        return 0

    if args.skip_colosseum and args.skip_opencode:
        print("Error: cannot skip both Colosseum and OpenCode.", file=sys.stderr)
        return 2

    bench_dir = pathlib.Path(__file__).resolve().parent
    repo_root = bench_dir.parent
    tasks_dir = bench_dir / "tasks"
    graders_dir = bench_dir / "graders"

    selected_tasks = TASKS
    if args.tasks:
        wanted = {item.strip() for item in args.tasks.split(",") if item.strip()}
        selected_tasks = [t for t in TASKS if t["id"] in wanted]
        unknown = wanted - {t["id"] for t in selected_tasks}
        if unknown:
            print(f"Error: unknown task ID(s): {', '.join(sorted(unknown))}", file=sys.stderr)
            return 2

    cc = resolve_binary(
        args.cc,
        [c for c in (os.environ.get("CC"), "clang", "cc", "gcc") if c],
        "C17 compiler",
    )

    colo_exe = ""
    colo_ver = ""
    if not args.skip_colosseum:
        colo_exe = resolve_binary(
            args.colo,
            [
                repo_root / "build" / exe_name("colo"),
                repo_root / "build-release" / exe_name("colo"),
                "colo",
            ],
            "colo binary",
        )
        colo_ver = probe_version(colo_exe)

    opencode_exe = ""
    opencode_ver = ""
    opencode_model = ""
    if not args.skip_opencode:
        opencode_exe = resolve_binary(args.opencode, ["opencode"], "opencode binary")
        opencode_ver = probe_version(opencode_exe)
        opencode_model = infer_opencode_model(args.model, args.opencode_model, args.opencode_config)

    # Always isolate workspaces outside the git repo so agents cannot discover bench/graders/.
    auto_temp = args.workdir is None
    if args.workdir:
        run_root = pathlib.Path(args.workdir).resolve()
        run_root.mkdir(parents=True, exist_ok=True)
        try:
            run_root.relative_to(repo_root)
            print(
                f"Warning: --workdir ({run_root}) is inside the repository tree; "
                "agents may discover bench/graders/. Prefer a system temp directory.",
                file=sys.stderr,
            )
        except ValueError:
            pass
    else:
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        run_root = pathlib.Path(tempfile.mkdtemp(prefix=f"colo-bench-{stamp}-"))

    print(f"Isolated benchmark workspace root: {run_root}")
    print(f"Compiler: {cc}")
    if colo_exe:
        print(f"Colosseum: {colo_exe} ({colo_ver or 'unknown'}) model={args.model}")
    if opencode_exe:
        print(f"OpenCode : {opencode_exe} ({opencode_ver or 'unknown'}) model={opencode_model}")

    results: list[dict[str, Any]] = []
    try:
        for task in selected_tasks:
            print(f"\n=== Task: {task['id']} ({task['title']}) ===")
            src_dir = tasks_dir / task["id"]
            entry: dict[str, Any] = {
                "task_id": task["id"],
                "title": task["title"],
            }
            if not args.skip_colosseum:
                entry["colosseum"] = run_colosseum_task(
                    colo_exe, cc, task, src_dir, run_root, graders_dir,
                    args.model, args.effort, args.timeout,
                )
            if not args.skip_opencode:
                entry["opencode"] = run_opencode_task(
                    opencode_exe, cc, task, src_dir, run_root, graders_dir,
                    opencode_model, args.opencode_config, args.timeout,
                )
            results.append(entry)
    finally:
        if auto_temp and not args.keep_workspaces:
            shutil.rmtree(run_root, ignore_errors=True)
        elif args.keep_workspaces:
            print(f"\nKept isolated workspaces in: {run_root}")

    print_summary(results, not args.skip_colosseum, not args.skip_opencode)

    summary = {
        "timestamp_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "model": args.model,
        "provider": args.provider_label,
        "colosseum_version": colo_ver,
        "opencode_version": opencode_ver,
        "pricing_reference": {
            "deepseek_per_1m": {
                "uncached_input": DEEPSEEK_RATES[0],
                "cached_input": DEEPSEEK_RATES[1],
                "output": DEEPSEEK_RATES[2],
            },
            "sonnet_per_1m": {
                "uncached_input": SONNET_RATES[0],
                "cached_input": SONNET_RATES[1],
                "output": SONNET_RATES[2],
            },
        },
        "tasks": results,
    }

    out_path = pathlib.Path(args.out) if args.out else (bench_dir / "results.json")
    out_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"\nSaved full benchmark results to: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
