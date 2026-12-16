#include "agent.h"
#include "config.h"
#include "gladius.h"
#include "mcp.h"
#include "server.h"
#include "themes.h"
#include "ui.h"
#include "updater.h"
#include <errno.h>
#include <getopt.h>
#include <json-glib/json-glib.h>
#include <locale.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#ifndef COLOSSEUM_VERSION
#define COLOSSEUM_VERSION "1.5.1"
#endif

static int replay(Session *s, const char *path, Finish finish, bool verbose) {
    FILE *file = !strcmp(path, "-") ? stdin : fopen(path, "rb");
    if (!file) {
        perror(path);
        return 1;
    }
    g_autofree char *raw = g_malloc(MESSAGE_LIMIT + 1);
    size_t len = fread(raw, 1, MESSAGE_LIMIT + 1, file);
    bool error = ferror(file);
    if (file != stdin) {
        fclose(file);
    }
    if (error || len > MESSAGE_LIMIT) {
        fputs("Cannot read message or input exceeds 256 KiB\n", stderr);
        return 1;
    }
    bool accepted;
    if (!session_apply(s, raw, len, finish, &accepted)) {
        fprintf(stderr, "%s\n", s->error);
        return 1;
    }
    g_autoptr(GPtrArray) events = session_turn_events(s);
    for (guint i = 0; i < events->len; i++) {
        Event *e = events->pdata[i];
        const char *kind = e->kind, *body = e->body;
        if (!strcmp(kind, "thoughts") || !strcmp(kind, "reasoning")) {
            continue;
        }
        bool section = !strcmp(kind, "err") || !strcmp(kind, "aborted") || !strcmp(kind, "out");
        if (!verbose && strcmp(kind, "say") && strcmp(kind, "status") && strcmp(kind, "partial")) {
            continue;
        }
        if (!strcmp(kind, "partial")) {
            fputs("[incomplete] ", stdout);
            if (!verbose && *body == '&' && strchr(body, ' ')) {
                body = strchr(body, ' ') + 1;
            }
        } else if (verbose) {
            printf("%s%s ", section ? "§" : "&", kind);
        }
        for (const char *p = body; *p;) {
            const char *next = g_utf8_next_char(p);
            if (g_unichar_iscntrl(g_utf8_get_char(p)) && *p != '\n' && *p != '\t') {
                fputs("", stdout);
            } else {
                fwrite(p, 1, (size_t)(next - p), stdout);
            }
            p = next;
        }
        puts(!verbose && !strcmp(kind, "status") ? "..." : "");
    }
    if (!verbose) {
        g_autofree char *summary = activity_summary(events, 0, events->len, false);
        if (summary) {
            printf("- %s\n", summary);
        }
    }
    return accepted ? 0 : 2;
}

static char *builder_to_json(JsonBuilder *b) {
    g_autoptr(JsonGenerator) gen = json_generator_new();
    g_autoptr(JsonNode) root = json_builder_get_root(b);
    json_generator_set_root(gen, root);
    return json_generator_to_data(gen, NULL);
}

static void headless_on_status(const char *st, void *ud) {
    bool verbose = *(bool *)ud;
    if (verbose && st && *st) {
        fprintf(stderr, "· %s...\n", st);
    }
}

static int run_headless(Session *s, ColoConfig *cfg, ProtocolProfile *prof, GPtrArray *prompts,
                        bool compact_between, bool verbose, bool json_out) {
    Agent *agent = agent_new(s, cfg, prof);
    AgentCallbacks cb = {.on_status = headless_on_status, .userdata = &verbose};
    int exit_code = 0;
    gint64 total_t0 = g_get_monotonic_time();
    AgentOutcome last_out = AGENT_DONE;
    g_autofree char *last_say = NULL;

    for (guint i = 0; i < prompts->len; i++) {
        const char *prompt = prompts->pdata[i];
        session_note(s, prompt);
        AgentOutcome out = agent_run_user(agent, prompt, &cb);
        last_out = out;
        g_free(last_say);
        last_say = session_latest(s, "say");
        if (!json_out && last_say && *last_say) {
            printf("%s\n", last_say);
        }
        if (verbose) {
            const AgentStats *st = &agent->stats;
            int hit_pct = st->total_prompt_tokens > 0
                              ? (int)((st->total_cached_tokens * 100) / st->total_prompt_tokens)
                              : 0;
            g_autofree char *reasoning = session_latest(s, "reasoning");
            fprintf(stderr,
                    "[turn %u] epoch=%d steps=%d in=%d out=%d cached=%d (total_in=%" G_GINT64_FORMAT
                    " total_out=%" G_GINT64_FORMAT " total_cached=%" G_GINT64_FORMAT
                    " %d%%) reasoning_chars=%zu\n",
                    i + 1, st->epoch, st->steps, st->last_prompt_tokens, st->last_completion_tokens,
                    st->last_cached_tokens, st->total_prompt_tokens, st->total_completion_tokens,
                    st->total_cached_tokens, hit_pct, reasoning ? strlen(reasoning) : 0);
        }
        if (out == AGENT_ERROR) {
            if (!json_out) {
                fprintf(stderr, "colo: %s\n", agent->last_error ? agent->last_error : "agent error");
            }
            exit_code = 1;
            break;
        }
        if (compact_between && i + 1 < prompts->len) {
            g_autofree char *csum = NULL;
            bool ok = agent_compact(agent, "manual", &cb, &csum);
            fprintf(stderr, "[compact] ok=%d %s\n", ok ? 1 : 0, csum ? csum : "");
        }
    }

    if (json_out) {
        gint64 elapsed_ms = (g_get_monotonic_time() - total_t0) / 1000;
        const AgentStats *st = &agent->stats;
        int hit_pct = st->total_prompt_tokens > 0
                          ? (int)((st->total_cached_tokens * 100) / st->total_prompt_tokens)
                          : 0;
        g_autoptr(JsonBuilder) b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "ok");
        json_builder_add_boolean_value(b, exit_code == 0);
        json_builder_set_member_name(b, "outcome");
        json_builder_add_string_value(b, last_out == AGENT_DONE          ? "done"
                                         : last_out == AGENT_WAITING_ASK ? "ask"
                                         : last_out == AGENT_CANCELLED   ? "cancelled"
                                                                         : "error");
        json_builder_set_member_name(b, "model");
        json_builder_add_string_value(b, cfg->model ? cfg->model : "");
        json_builder_set_member_name(b, "say");
        json_builder_add_string_value(b, last_say ? last_say : "");
        if (agent->last_error) {
            json_builder_set_member_name(b, "error");
            json_builder_add_string_value(b, agent->last_error);
        }
        json_builder_set_member_name(b, "elapsed_ms");
        json_builder_add_int_value(b, elapsed_ms);
        json_builder_set_member_name(b, "stats");
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "epoch");
        json_builder_add_int_value(b, st->epoch);
        json_builder_set_member_name(b, "compactions");
        json_builder_add_int_value(b, st->compactions);
        json_builder_set_member_name(b, "steps");
        json_builder_add_int_value(b, st->steps);
        json_builder_set_member_name(b, "prompt_tokens");
        json_builder_add_int_value(b, st->total_prompt_tokens);
        json_builder_set_member_name(b, "completion_tokens");
        json_builder_add_int_value(b, st->total_completion_tokens);
        json_builder_set_member_name(b, "cached_tokens");
        json_builder_add_int_value(b, st->total_cached_tokens);
        json_builder_set_member_name(b, "reasoning_tokens");
        json_builder_add_int_value(b, st->total_reasoning_tokens);
        json_builder_set_member_name(b, "cache_hit_pct");
        json_builder_add_int_value(b, hit_pct);
        json_builder_end_object(b);
        json_builder_end_object(b);
        g_autofree char *js = builder_to_json(b);
        printf("%s\n", js);
        fflush(stdout);
    }

    agent_free(agent);
    return exit_code;
}

// ---------- Stdio NDJSON Headless Backend Mode ----------

static void stdio_emit(const char *type, JsonBuilder *b) {
    g_autofree char *js = builder_to_json(b);
    (void)type;
    printf("%s\n", js);
    fflush(stdout);
}

static void stdio_on_status(const char *st, void *ud) {
    (void)ud;
    g_autoptr(JsonBuilder) b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "status");
    json_builder_set_member_name(b, "status");
    json_builder_add_string_value(b, st ? st : "");
    json_builder_end_object(b);
    stdio_emit("status", b);
}

static void stdio_on_tool_start(const char *name, const char *arg, const char *body, void *ud) {
    (void)ud;
    (void)body;
    g_autoptr(JsonBuilder) b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "tool_start");
    json_builder_set_member_name(b, "name");
    json_builder_add_string_value(b, name ? name : "");
    json_builder_set_member_name(b, "argument");
    json_builder_add_string_value(b, arg ? arg : "");
    json_builder_end_object(b);
    stdio_emit("tool_start", b);
}

static void stdio_on_tool_result(const char *name, const char *arg, const char *kind,
                                 const char *output, void *ud) {
    (void)ud;
    g_autoptr(JsonBuilder) b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "tool_result");
    json_builder_set_member_name(b, "name");
    json_builder_add_string_value(b, name ? name : "");
    json_builder_set_member_name(b, "argument");
    json_builder_add_string_value(b, arg ? arg : "");
    json_builder_set_member_name(b, "kind");
    json_builder_add_string_value(b, kind ? kind : "out");
    json_builder_set_member_name(b, "output");
    json_builder_add_string_value(b, output ? output : "");
    json_builder_end_object(b);
    stdio_emit("tool_result", b);
}

static int run_stdio_backend(Session *s, ColoConfig *cfg, ProtocolProfile *prof) {
    Agent *agent = agent_new(s, cfg, prof);
    AgentCallbacks cb = {
        .on_status = stdio_on_status,
        .on_tool_start = stdio_on_tool_start,
        .on_tool_result = stdio_on_tool_result,
    };

    {
        g_autoptr(JsonBuilder) b = json_builder_new();
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "type");
        json_builder_add_string_value(b, "ready");
        json_builder_set_member_name(b, "version");
        json_builder_add_string_value(b, COLOSSEUM_VERSION);
        json_builder_set_member_name(b, "root");
        json_builder_add_string_value(b, s->path ? s->path : ".");
        json_builder_set_member_name(b, "connected");
        json_builder_add_boolean_value(b, config_is_connected(cfg));
        json_builder_end_object(b);
        stdio_emit("ready", b);
    }

    char line[65536];
    while (fgets(line, sizeof line, stdin)) {
        g_strstrip(line);
        if (!*line) {
            continue;
        }
        g_autoptr(JsonParser) parser = json_parser_new();
        if (!json_parser_load_from_data(parser, line, -1, NULL)) {
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "error");
            json_builder_set_member_name(b, "error");
            json_builder_add_string_value(b, "Invalid JSON input line");
            json_builder_end_object(b);
            stdio_emit("error", b);
            continue;
        }
        JsonNode *root = json_parser_get_root(parser);
        if (!root || !JSON_NODE_HOLDS_OBJECT(root)) {
            continue;
        }
        JsonObject *obj = json_node_get_object(root);
        const char *type = json_object_has_member(obj, "type")
                               ? json_object_get_string_member(obj, "type")
                               : "";
        if (g_str_equal(type, "quit") || g_str_equal(type, "exit")) {
            break;
        }
        if (g_str_equal(type, "packs")) {
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "packs");
            json_builder_set_member_name(b, "packs");
            json_builder_begin_array(b);
            for (guint i = 0; agent->profile->packs && i < agent->profile->packs->len; i++) {
                const PackInfo *pk = agent->profile->packs->pdata[i];
                json_builder_begin_object(b);
                json_builder_set_member_name(b, "name");
                json_builder_add_string_value(b, pk->name);
                json_builder_set_member_name(b, "builtin");
                json_builder_add_boolean_value(b, pk->builtin);
                json_builder_set_member_name(b, "enabled");
                json_builder_add_boolean_value(b, pk->enabled);
                json_builder_end_object(b);
            }
            json_builder_end_array(b);
            json_builder_end_object(b);
            stdio_emit("packs", b);
        } else if (g_str_equal(type, "pack_toggle")) {
            const char *pname = json_object_has_member(obj, "pack")
                                    ? json_object_get_string_member(obj, "pack")
                                    : "";
            bool en = json_object_has_member(obj, "enabled")
                          ? json_object_get_boolean_member(obj, "enabled")
                          : true;
            bool ok = profile_set_pack_enabled(agent->profile, pname, en);
            if (ok) {
                agent_refresh_system_prompt(agent);
            }
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "pack_toggle");
            json_builder_set_member_name(b, "ok");
            json_builder_add_boolean_value(b, ok);
            json_builder_set_member_name(b, "pack");
            json_builder_add_string_value(b, pname);
            json_builder_set_member_name(b, "enabled");
            json_builder_add_boolean_value(b, en);
            json_builder_end_object(b);
            stdio_emit("pack_toggle", b);
        } else if (g_str_equal(type, "pack_load")) {
            const char *path = json_object_has_member(obj, "path")
                                   ? json_object_get_string_member(obj, "path")
                                   : "";
            char perr[256] = {0};
            bool ok = profile_load_pack_file(agent->profile, path, perr, sizeof perr);
            if (ok) {
                agent_refresh_system_prompt(agent);
            }
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "pack_load");
            json_builder_set_member_name(b, "ok");
            json_builder_add_boolean_value(b, ok);
            if (!ok) {
                json_builder_set_member_name(b, "error");
                json_builder_add_string_value(b, perr);
            }
            json_builder_end_object(b);
            stdio_emit("pack_load", b);
        } else if (g_str_equal(type, "prompt")) {
            g_autofree char *pr = prompt_build(agent->profile);
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "prompt");
            json_builder_set_member_name(b, "prompt");
            json_builder_add_string_value(b, pr);
            json_builder_end_object(b);
            stdio_emit("prompt", b);
        } else if (g_str_equal(type, "reset")) {
            session_new(s);
            agent_reset(agent);
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "reset");
            json_builder_set_member_name(b, "ok");
            json_builder_add_boolean_value(b, TRUE);
            json_builder_set_member_name(b, "session_id");
            json_builder_add_int_value(b, s->id);
            json_builder_end_object(b);
            stdio_emit("reset", b);
        } else if (g_str_equal(type, "compact")) {
            g_autofree char *csum = NULL;
            bool ok = agent_compact(agent, "manual", &cb, &csum);
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "compact");
            json_builder_set_member_name(b, "ok");
            json_builder_add_boolean_value(b, ok);
            json_builder_set_member_name(b, "summary");
            json_builder_add_string_value(b, csum ? csum : "");
            json_builder_end_object(b);
            stdio_emit("compact", b);
        } else if (g_str_equal(type, "run")) {
            const char *prompt = json_object_has_member(obj, "prompt")
                                     ? json_object_get_string_member(obj, "prompt")
                                     : "";
            gint64 t0 = g_get_monotonic_time();
            session_note(s, prompt);
            AgentOutcome out = agent_run_user(agent, prompt, &cb);
            gint64 elapsed_ms = (g_get_monotonic_time() - t0) / 1000;
            g_autofree char *say = session_latest(s, "say");
            const AgentStats *st = &agent->stats;
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "done");
            json_builder_set_member_name(b, "ok");
            json_builder_add_boolean_value(b, out != AGENT_ERROR);
            json_builder_set_member_name(b, "say");
            json_builder_add_string_value(b, say ? say : "");
            if (out == AGENT_ERROR && agent->last_error) {
                json_builder_set_member_name(b, "error");
                json_builder_add_string_value(b, agent->last_error);
            }
            json_builder_set_member_name(b, "elapsed_ms");
            json_builder_add_int_value(b, elapsed_ms);
            json_builder_set_member_name(b, "prompt_tokens");
            json_builder_add_int_value(b, st->total_prompt_tokens);
            json_builder_set_member_name(b, "completion_tokens");
            json_builder_add_int_value(b, st->total_completion_tokens);
            json_builder_set_member_name(b, "cached_tokens");
            json_builder_add_int_value(b, st->total_cached_tokens);
            json_builder_end_object(b);
            stdio_emit("done", b);
        } else {
            g_autoptr(JsonBuilder) b = json_builder_new();
            json_builder_begin_object(b);
            json_builder_set_member_name(b, "type");
            json_builder_add_string_value(b, "error");
            json_builder_set_member_name(b, "error");
            json_builder_add_string_value(b, "Unknown stdio command type");
            json_builder_end_object(b);
            stdio_emit("error", b);
        }
    }

    agent_free(agent);
    return 0;
}

static ProtocolProfile *build_profile_from_cli(const ColoConfig *cfg, bool for_print_prompt,
                                               const char *workspace_root, bool load_default_packs,
                                               GPtrArray *pack_dirs, GPtrArray *pack_files,
                                               const char *profile_path, const char *agent_name,
                                               const char *agent_role, const char *packs_csv,
                                               const char *enable_packs_csv,
                                               const char *disable_packs_csv,
                                               const char *enable_csv, const char *disable_csv,
                                               int thoughts_opt, int status_opt, int say_opt,
                                               char *err, size_t err_size) {
    ProtocolProfile *prof = for_print_prompt ? profile_new_default() : agent_default_profile(cfg);
    if (load_default_packs && !for_print_prompt) {
        profile_load_default_packs(prof, workspace_root);
    }
    for (guint i = 0; pack_dirs && i < pack_dirs->len; i++) {
        profile_load_packs_dir(prof, pack_dirs->pdata[i]);
    }
    for (guint i = 0; pack_files && i < pack_files->len; i++) {
        if (!profile_load_pack_file(prof, pack_files->pdata[i], err, err_size)) {
            profile_free(prof);
            return NULL;
        }
    }
    if (profile_path) {
        if (!profile_load_file(prof, profile_path, err, err_size)) {
            profile_free(prof);
            return NULL;
        }
    }
    profile_set_identity(prof, agent_name, agent_role);
    if (packs_csv) {
        // Support built-in pack names (all, none, core, fs, ...) AND loaded custom pack names!
        bool has_all = false;
        unsigned builtin_mask = 0;
        g_autoptr(GPtrArray) custom_enable = g_ptr_array_new_with_free_func(g_free);
        g_auto(GStrv) parts = g_strsplit(packs_csv, ",", -1);
        for (char **it = parts; *it; it++) {
            char *s = g_strstrip(*it);
            if (!*s || g_str_equal(s, "none")) {
                continue;
            }
            if (g_str_equal(s, "all")) {
                has_all = true;
                builtin_mask |= PACK_ALL;
                continue;
            }
            bool bok = false;
            unsigned bit = profile_parse_pack_list(s, &bok);
            if (bok && bit) {
                builtin_mask |= bit;
            } else if (profile_find_pack(prof, s)) {
                g_ptr_array_add(custom_enable, g_strdup(s));
            } else {
                snprintf(err, err_size, "unknown pack in --packs=%s", s);
                profile_free(prof);
                return NULL;
            }
        }
        profile_set_packs(prof, builtin_mask);
        if (!has_all) {
            for (guint i = 0; prof->packs && i < prof->packs->len; i++) {
                PackInfo *pk = prof->packs->pdata[i];
                if (!pk->builtin) {
                    profile_set_pack_enabled(prof, pk->name, false);
                }
            }
        } else {
            for (guint i = 0; prof->packs && i < prof->packs->len; i++) {
                PackInfo *pk = prof->packs->pdata[i];
                if (!pk->builtin) {
                    profile_set_pack_enabled(prof, pk->name, true);
                }
            }
        }
        for (guint i = 0; i < custom_enable->len; i++) {
            profile_set_pack_enabled(prof, custom_enable->pdata[i], true);
        }
    }
    if (disable_packs_csv) {
        g_auto(GStrv) parts = g_strsplit(disable_packs_csv, ",", -1);
        for (char **it = parts; *it; it++) {
            char *s = g_strstrip(*it);
            if (*s && !profile_set_pack_enabled(prof, s, false)) {
                snprintf(err, err_size, "unknown pack in --disable-pack=%s", s);
                profile_free(prof);
                return NULL;
            }
        }
    }
    if (enable_packs_csv) {
        g_auto(GStrv) parts = g_strsplit(enable_packs_csv, ",", -1);
        for (char **it = parts; *it; it++) {
            char *s = g_strstrip(*it);
            if (*s && !profile_set_pack_enabled(prof, s, true)) {
                snprintf(err, err_size, "unknown pack in --enable-pack=%s", s);
                profile_free(prof);
                return NULL;
            }
        }
    }
    if (thoughts_opt >= 0) {
        profile_set_thoughts(prof, (ThoughtsMode)thoughts_opt);
    }
    if (status_opt == 0) {
        profile_set_status(prof, false);
    }
    if (say_opt == 0) {
        profile_set_say(prof, false, false);
    }
    if (disable_csv) {
        g_auto(GStrv) parts = g_strsplit(disable_csv, ",", -1);
        for (char **it = parts; *it; it++) {
            char *s = g_strstrip(*it);
            if (*s) {
                profile_set_command_enabled(prof, s, false);
            }
        }
    }
    if (enable_csv) {
        g_auto(GStrv) parts = g_strsplit(enable_csv, ",", -1);
        for (char **it = parts; *it; it++) {
            char *s = g_strstrip(*it);
            if (*s) {
                profile_set_command_enabled(prof, s, true);
            }
        }
    }
    return prof;
}

static void cli_update_progress(UpdateState st, int pct, const char *msg, void *ud) {
    (void)st;
    (void)ud;
    if (st == UPDATE_DOWNLOADING) {
        fprintf(stderr, "\r  %s (%d%%)   ", msg ? msg : "Downloading...", pct);
    } else {
        fprintf(stderr, "\n  %s\n", msg ? msg : "");
    }
    fflush(stderr);
}

static int run_cli_update(bool check_only) {
    UpdateStatus st = {0};
    g_autofree char *err = NULL;
    printf("Checking for Colosseum updates (current: v%s, platform: %s)...\n", COLOSSEUM_VERSION,
           updater_platform_target());
    if (!updater_check_sync(&st, &err)) {
        fprintf(stderr, "Update check failed: %s\n", err ? err : "unknown error");
        update_status_clear(&st);
        return 1;
    }
    if (st.state != UPDATE_AVAILABLE) {
        printf("Colosseum v%s is already up to date (latest: %s).\n", COLOSSEUM_VERSION,
               st.tag_name ? st.tag_name : COLOSSEUM_VERSION);
        update_status_clear(&st);
        return 0;
    }
    printf("New version available: %s -> %s\n", COLOSSEUM_VERSION, st.tag_name);
    if (st.release_url && *st.release_url) {
        printf("Release: %s\n", st.release_url);
    }
    if (check_only) {
        update_status_clear(&st);
        return 0;
    }
    g_autofree char *stage_dir = NULL;
    if (!updater_prepare_sync(&st, cli_update_progress, NULL, &stage_dir, &err)) {
        fprintf(stderr, "\nUpdate failed: %s\n", err ? err : "unknown error");
        update_status_clear(&st);
        return 1;
    }
    printf("\nUpdate ready — launching Colosseum %s...\n", st.tag_name);
    fflush(stdout);
    // For CLI `colo update`, relaunch with `--version` so user sees the updated binary verify itself.
    char *ver_argv[] = {(char *)"colo", (char *)"--version", NULL};
    updater_set_launch_args(2, ver_argv);
    if (!updater_execute_restart(stage_dir, false, true, &err)) {
        fprintf(stderr, "Update handoff failed: %s\n", err ? err : "unknown error");
        update_status_clear(&st);
        return 1;
    }
    update_status_clear(&st);
    return 0;
}

int main(int argc, char **argv) {
    setlocale(LC_ALL, "");
    umask(0077);
    updater_set_launch_args(argc, argv);
    const char *root = ".", *file = NULL, *db = NULL;
    const char *profile_path = NULL, *agent_name = NULL, *agent_role = NULL;
    const char *packs_csv = NULL, *enable_packs_csv = NULL, *disable_packs_csv = NULL;
    const char *enable_csv = NULL, *disable_csv = NULL;
    const char *cli_url = NULL, *cli_key = NULL, *cli_model = NULL, *cli_effort = NULL;
    const char *cli_api = NULL;
    const char *cli_model_explore = NULL, *cli_model_work = NULL;
    const char *cli_model_review = NULL, *cli_model_title = NULL;
    const char *cli_gladius_bin = NULL, *cli_gladius_account = NULL;
    bool cli_gladius = false;
    bool motion = getenv("COLOSSEUM_REDUCED_MOTION") == NULL;
    Finish finish = COMPLETE;
    bool verbose = false, print_prompt = false, compact_between = false;
    bool json_out = false, stdio_mode = false, load_default_packs = true;
    bool serve_mode = false, api_only = false, open_browser = false;
    const char *srv_host = "127.0.0.1";
    int srv_port = 4096;
    const char *srv_token = getenv("COLOSSEUM_SERVER_TOKEN");
    const char *srv_cors = "*";
    const char *srv_web_dir = NULL;

    int thoughts_opt = -1, status_opt = -1, say_opt = -1, auto_title_opt = -1;
    g_autoptr(GPtrArray) prompts = g_ptr_array_new();
    g_autoptr(GPtrArray) pack_files = g_ptr_array_new();
    g_autoptr(GPtrArray) pack_dirs = g_ptr_array_new();

    // Support friendly subcommands: `colo serve ...`, `colo web ...`, `colo stdio ...`, `colo pack ...`
    if (argc >= 2 && argv[1][0] != '-') {
        if (g_str_equal(argv[1], "pack") || g_str_equal(argv[1], "packs")) {
            const char *action = argc >= 3 ? argv[2] : "list";
            bool ws_scope = false;
            const char *arg_val = NULL;
            for (int i = 3; i < argc; i++) {
                if (g_str_equal(argv[i], "--workspace") || g_str_equal(argv[i], "-w")) {
                    ws_scope = true;
                } else if (!arg_val) {
                    arg_val = argv[i];
                }
            }
            g_autofree char *cwd = g_get_current_dir();
            ProtocolProfile *prof = profile_new_default();
            profile_load_default_packs(prof, cwd);
            if (g_str_equal(action, "install") || g_str_equal(action, "add")) {
                if (!arg_val) {
                    fputs("Usage: colo pack install <file.lua|file.ini|folder|url> [--workspace]\n",
                          stderr);
                    profile_free(prof);
                    return 2;
                }
                char ierr[256] = {0};
                g_autofree char *installed = NULL;
                if (!profile_install_pack_addon(prof, arg_val, ws_scope ? cwd : NULL, &installed,
                                                ierr, sizeof ierr)) {
                    fprintf(stderr, "Failed to install pack addon: %s\n", ierr);
                    profile_free(prof);
                    return 1;
                }
                printf("Installed pack addon '%s' (%s)\n", installed ? installed : "addon",
                       ws_scope ? "workspace" : "global");
                profile_free(prof);
                return 0;
            }
            if (g_str_equal(action, "remove") || g_str_equal(action, "rm") ||
                g_str_equal(action, "delete")) {
                if (!arg_val) {
                    fputs("Usage: colo pack remove <name>\n", stderr);
                    profile_free(prof);
                    return 2;
                }
                char derr[256] = {0};
                if (!profile_delete_custom_pack(prof, arg_val, true, derr, sizeof derr)) {
                    fprintf(stderr, "Failed to remove pack '%s': %s\n", arg_val, derr);
                    profile_free(prof);
                    return 1;
                }
                printf("Removed custom pack '%s'\n", arg_val);
                profile_free(prof);
                return 0;
            }
            // Default: list
            g_autofree char *gdir = profile_packs_dir();
            printf("Global packs dir: %s\n", gdir);
            for (guint i = 0; prof->packs && i < prof->packs->len; i++) {
                const PackInfo *pk = prof->packs->pdata[i];
                printf("  %-14s [%s, %s]  %s\n", pk->name, pk->builtin ? "builtin" : "custom",
                       pk->enabled ? "on" : "off", pk->description ? pk->description : "");
            }
            profile_free(prof);
            return 0;
        } else if (g_str_equal(argv[1], "update")) {
            bool check_only = false;
            for (int i = 2; i < argc; i++) {
                if (g_str_equal(argv[i], "--check") || g_str_equal(argv[i], "-c")) {
                    check_only = true;
                }
            }
            return run_cli_update(check_only);
        } else if (g_str_equal(argv[1], "serve")) {
            serve_mode = true;
            argv[1] = argv[0];
            argv++;
            argc--;
        } else if (g_str_equal(argv[1], "web")) {
            serve_mode = true;
            open_browser = true;
            argv[1] = argv[0];
            argv++;
            argc--;
        } else if (g_str_equal(argv[1], "stdio")) {
            stdio_mode = true;
            argv[1] = argv[0];
            argv++;
            argc--;
        }
    }

    enum {
        OPT_PROFILE = 1000,
        OPT_NAME,
        OPT_ROLE,
        OPT_PACKS,
        OPT_ENABLE_PACK,
        OPT_DISABLE_PACK,
        OPT_PACK_FILE,
        OPT_PACK_DIR,
        OPT_NO_DEFAULT_PACKS,
        OPT_ENABLE,
        OPT_DISABLE,
        OPT_NO_THOUGHTS,
        OPT_WITH_THOUGHTS,
        OPT_NO_STATUS,
        OPT_NO_SAY,
        OPT_NO_AUTO_TITLE,
        OPT_AUTO_TITLE,
        OPT_PRINT_PROMPT,
        OPT_BASE_URL,
        OPT_API_KEY,
        OPT_API,
        OPT_EFFORT,
        OPT_PROMPT,
        OPT_COMPACT_BETWEEN,
        OPT_JSON,
        OPT_STDIO,
        OPT_SERVE,
        OPT_WEB,
        OPT_HOST,
        OPT_PORT,
        OPT_API_ONLY,
        OPT_OPEN,
        OPT_TOKEN,
        OPT_CORS,
        OPT_WEB_DIR,
        OPT_GLADIUS,
        OPT_GLADIUS_BIN,
        OPT_GLADIUS_ACCOUNT,
        OPT_MODEL_EXPLORE,
        OPT_MODEL_WORK,
        OPT_MODEL_REVIEW,
        OPT_MODEL_TITLE
    };
    const struct option options[] = {
        {"root", 1, NULL, 'r'},
        {"replay", 1, NULL, 'p'},
        {"finish", 1, NULL, 'f'},
        {"memory", 0, NULL, 'm'},
        {"no-motion", 0, NULL, 'n'},
        {"help", 0, NULL, 'h'},
        {"version", 0, NULL, 'V'},
        {"verbose", 0, NULL, 'v'},
        {"model", 1, NULL, 'M'},
        {"model-explore", 1, NULL, OPT_MODEL_EXPLORE},
        {"model-work", 1, NULL, OPT_MODEL_WORK},
        {"model-review", 1, NULL, OPT_MODEL_REVIEW},
        {"model-title", 1, NULL, OPT_MODEL_TITLE},
        {"base-url", 1, NULL, OPT_BASE_URL},
        {"api-key", 1, NULL, OPT_API_KEY},
        {"api", 1, NULL, OPT_API},
        {"effort", 1, NULL, OPT_EFFORT},
        {"prompt", 1, NULL, OPT_PROMPT},
        {"compact-between", 0, NULL, OPT_COMPACT_BETWEEN},
        {"json", 0, NULL, OPT_JSON},
        {"stdio", 0, NULL, OPT_STDIO},
        {"serve", 0, NULL, OPT_SERVE},
        {"web", 0, NULL, OPT_WEB},
        {"host", 1, NULL, OPT_HOST},
        {"port", 1, NULL, OPT_PORT},
        {"api-only", 0, NULL, OPT_API_ONLY},
        {"open", 0, NULL, OPT_OPEN},
        {"token", 1, NULL, OPT_TOKEN},
        {"cors", 1, NULL, OPT_CORS},
        {"web-dir", 1, NULL, OPT_WEB_DIR},
        {"gladius", 0, NULL, OPT_GLADIUS},
        {"gladius-bin", 1, NULL, OPT_GLADIUS_BIN},
        {"gladius-account", 1, NULL, OPT_GLADIUS_ACCOUNT},
        {"profile", 1, NULL, OPT_PROFILE},
        {"name", 1, NULL, OPT_NAME},
        {"role", 1, NULL, OPT_ROLE},
        {"packs", 1, NULL, OPT_PACKS},
        {"enable-pack", 1, NULL, OPT_ENABLE_PACK},
        {"disable-pack", 1, NULL, OPT_DISABLE_PACK},
        {"pack-file", 1, NULL, OPT_PACK_FILE},
        {"pack-dir", 1, NULL, OPT_PACK_DIR},
        {"no-default-packs", 0, NULL, OPT_NO_DEFAULT_PACKS},
        {"enable", 1, NULL, OPT_ENABLE},
        {"disable", 1, NULL, OPT_DISABLE},
        {"no-thoughts", 0, NULL, OPT_NO_THOUGHTS},
        {"with-thoughts", 0, NULL, OPT_WITH_THOUGHTS},
        {"no-status", 0, NULL, OPT_NO_STATUS},
        {"no-say", 0, NULL, OPT_NO_SAY},
        {"no-auto-title", 0, NULL, OPT_NO_AUTO_TITLE},
        {"auto-title", 0, NULL, OPT_AUTO_TITLE},
        {"print-prompt", 0, NULL, OPT_PRINT_PROMPT},
        {NULL, 0, NULL, 0}};
    int opt;
    while ((opt = getopt_long(argc, argv, "", options, NULL)) != -1) {
        switch (opt) {
        case 'M':
            cli_model = optarg;
            break;
        case OPT_BASE_URL:
            cli_url = optarg;
            break;
        case OPT_API_KEY:
            cli_key = optarg;
            break;
        case OPT_API:
            cli_api = optarg;
            break;
        case OPT_EFFORT:
            cli_effort = optarg;
            break;
        case OPT_PROMPT:
            g_ptr_array_add(prompts, (gpointer)optarg);
            break;
        case OPT_COMPACT_BETWEEN:
            compact_between = true;
            break;
        case OPT_JSON:
            json_out = true;
            break;
        case OPT_STDIO:
            stdio_mode = true;
            break;
        case OPT_SERVE:
            serve_mode = true;
            break;
        case OPT_WEB:
            serve_mode = true;
            open_browser = true;
            break;
        case OPT_HOST:
            srv_host = optarg;
            break;
        case OPT_PORT:
            srv_port = atoi(optarg);
            if (srv_port < 0 || srv_port > 65535) {
                fputs("Invalid --port (expected 0-65535)\n", stderr);
                return 2;
            }
            break;
        case OPT_API_ONLY:
            api_only = true;
            serve_mode = true;
            break;
        case OPT_OPEN:
            open_browser = true;
            break;
        case OPT_TOKEN:
            srv_token = optarg;
            break;
        case OPT_CORS:
            srv_cors = optarg;
            break;
        case OPT_WEB_DIR:
            srv_web_dir = optarg;
            break;
        case OPT_GLADIUS:
            cli_gladius = true;
            break;
        case OPT_GLADIUS_BIN:
            cli_gladius_bin = optarg;
            break;
        case OPT_GLADIUS_ACCOUNT:
            cli_gladius_account = optarg;
            break;
        case OPT_MODEL_EXPLORE:
            cli_model_explore = optarg;
            break;
        case OPT_MODEL_WORK:
            cli_model_work = optarg;
            break;
        case OPT_MODEL_REVIEW:
            cli_model_review = optarg;
            break;
        case OPT_MODEL_TITLE:
            cli_model_title = optarg;
            break;
        case 'r':
            root = optarg;
            break;
        case 'p':
            file = optarg;
            break;
        case 'm':
            db = ":memory:";
            break;
        case 'v':
            verbose = true;
            break;
        case 'n':
            motion = false;
            break;
        case 'f':
            if (!finish_parse(optarg, &finish)) {
                fputs("Unknown finish reason\n", stderr);
                return 2;
            }
            break;
        case OPT_PROFILE:
            profile_path = optarg;
            break;
        case OPT_NAME:
            agent_name = optarg;
            break;
        case OPT_ROLE:
            agent_role = optarg;
            break;
        case OPT_PACKS:
            packs_csv = optarg;
            break;
        case OPT_ENABLE_PACK:
            enable_packs_csv = optarg;
            break;
        case OPT_DISABLE_PACK:
            disable_packs_csv = optarg;
            break;
        case OPT_PACK_FILE:
            g_ptr_array_add(pack_files, (gpointer)optarg);
            break;
        case OPT_PACK_DIR:
            g_ptr_array_add(pack_dirs, (gpointer)optarg);
            break;
        case OPT_NO_DEFAULT_PACKS:
            load_default_packs = false;
            break;
        case OPT_ENABLE:
            enable_csv = optarg;
            break;
        case OPT_DISABLE:
            disable_csv = optarg;
            break;
        case OPT_NO_THOUGHTS:
            thoughts_opt = THOUGHTS_OFF;
            break;
        case OPT_WITH_THOUGHTS:
            thoughts_opt = THOUGHTS_REQUIRED;
            break;
        case OPT_NO_STATUS:
            status_opt = 0;
            break;
        case OPT_NO_SAY:
            say_opt = 0;
            break;
        case OPT_NO_AUTO_TITLE:
            auto_title_opt = 0;
            break;
        case OPT_AUTO_TITLE:
            auto_title_opt = 1;
            break;
        case OPT_PRINT_PROMPT:
            print_prompt = true;
            break;
        case 'V':
            puts("Colosseum (colo) " COLOSSEUM_VERSION);
            return 0;
        case 'h':
            puts("Colosseum (colo) " COLOSSEUM_VERSION " · composable AI coding agent harness\n\n"
                 "TUI:\n"
                 "  colo [--root DIR] [--memory] [--no-motion] [--no-auto-title] [--version]\n"
                 "       [--api openai|anthropic|google] [--base-url URL] [--api-key KEY]\n"
                 "       [--model ID] [--effort off|low|medium|high]\n"
                 "       [--model-explore ID] [--model-work ID] [--model-review ID] [--model-title ID]\n\n"
                 "Web Server & Headless Backend:\n"
                 "  colo serve [--host 127.0.0.1] [--port 4096] [--open] [--api-only]\n"
                 "             [--token SECRET] [--cors ORIGIN] [--web-dir DIR]\n"
                 "  colo web   [--port 4096]            (shortcut for `colo serve --open`)\n"
                 "  colo stdio [--root DIR]             (NDJSON stdin/stdout backend engine)\n"
                 "  colo --prompt TEXT [--json] [--compact-between] [--verbose]\n"
                 "  colo --replay FILE|- [--verbose] [--finish complete|length|error|filter|unknown]\n\n"
                 "Packs & Composable Profiles:\n"
                 "  colo pack install <file.lua|file.ini|folder|url> [--workspace]\n"
                 "  colo pack list | colo pack remove <name>\n"
                 "  colo update [--check]               (check or install latest GitHub release)\n"
                 "  colo [--profile FILE] [--pack-file FILE] [--pack-dir DIR] [--no-default-packs]\n"
                 "       [--packs all|none|core,fs,exec,web,vision,subagents,skills,mcp,<custom>]\n"
                 "       [--enable-pack NAME,...] [--disable-pack NAME,...]\n"
                 "       [--enable CMD,...] [--disable CMD,...] [--print-prompt]\n"
                 "       [--name NAME] [--role ROLE] [--no-thoughts|--with-thoughts] [--no-status] [--no-say]\n\n"
                 "Inside the TUI: /cd, /connect, /providers, /model, /packs, /mcp, /plan, /todo,\n"
                 "/theme, /effort, /compact, /undo, /help, Ctrl+Q quits.");
            return 0;
        default:
            return 2;
        }
    }
    if (optind != argc ||
        (!file && !print_prompt && !prompts->len && !serve_mode && !stdio_mode &&
         (finish != COMPLETE || verbose))) {
        fputs("See --help for usage\n", stderr);
        return 2;
    }

    ColoConfig *cfg = config_load();
    if (cli_gladius) {
        ProviderConfig *gp = config_find_provider(cfg, "gladius");
        const char *gurl = cli_url ? cli_url : (gp && gp->base_url ? gp->base_url : "");
        const char *gkey = cli_key ? cli_key : (gp && gp->api_key ? gp->api_key : "");
        const char *gmod =
            cli_model ? cli_model : (gp && gp->model && *gp->model ? gp->model : "frontier");
        const char *gbin =
            cli_gladius_bin ? cli_gladius_bin : (gp && gp->gladius_bin ? gp->gladius_bin : "");
        const char *gacc = cli_gladius_account
                               ? cli_gladius_account
                               : (gp && gp->gladius_account ? gp->gladius_account : "");
        bool auto_start = (!gurl || !*gurl);
        config_upsert_gladius(cfg, "gladius", "Gladius (Arena.ai)", gurl, gkey, gmod, gbin, gacc,
                              auto_start);
        config_select_provider(cfg, "gladius");
    } else {
        if (cli_url) {
            config_set_base_url(cfg, cli_url);
        }
        if (cli_api) {
            if (g_ascii_strcasecmp(cli_api, "openai") != 0 &&
                g_ascii_strcasecmp(cli_api, "anthropic") != 0 &&
                g_ascii_strcasecmp(cli_api, "google") != 0 &&
                g_ascii_strcasecmp(cli_api, "gemini") != 0) {
                fputs("Unknown --api. Expected: openai, anthropic, or google.\n", stderr);
                config_free(cfg);
                return 2;
            }
            if (!*cfg->base_url) {
                if (g_ascii_strcasecmp(cli_api, "anthropic") == 0) {
                    config_set_base_url(cfg, "https://api.anthropic.com/v1");
                } else if (g_ascii_strcasecmp(cli_api, "google") == 0 ||
                           g_ascii_strcasecmp(cli_api, "gemini") == 0) {
                    config_set_base_url(cfg, "https://generativelanguage.googleapis.com/v1beta");
                }
            }
            config_set_provider_kind(cfg, cli_api);
        }
        if (cli_key) {
            config_set_api_key(cfg, cli_key);
        }
        if (cli_model) {
            config_set_model(cfg, cli_model);
        }
        if (cli_gladius_bin) {
            config_set_gladius_bin(cfg, cli_gladius_bin);
        }
        if (cli_gladius_account) {
            config_set_gladius_account(cfg, cli_gladius_account);
        }
    }
    if (cli_model_explore) {
        g_autofree char *merr = NULL;
        if (!config_set_slot_model(cfg, MODEL_SLOT_EXPLORE, cli_model_explore, &merr)) {
            fprintf(stderr, "colo: --model-explore: %s\n", merr ? merr : "invalid model");
            config_free(cfg);
            return 2;
        }
    }
    if (cli_model_work) {
        g_autofree char *merr = NULL;
        if (!config_set_slot_model(cfg, MODEL_SLOT_WORK, cli_model_work, &merr)) {
            fprintf(stderr, "colo: --model-work: %s\n", merr ? merr : "invalid model");
            config_free(cfg);
            return 2;
        }
    }
    if (cli_model_review) {
        g_autofree char *merr = NULL;
        if (!config_set_slot_model(cfg, MODEL_SLOT_REVIEW, cli_model_review, &merr)) {
            fprintf(stderr, "colo: --model-review: %s\n", merr ? merr : "invalid model");
            config_free(cfg);
            return 2;
        }
    }
    if (cli_model_title) {
        g_autofree char *merr = NULL;
        if (!config_set_slot_model(cfg, MODEL_SLOT_TITLE, cli_model_title, &merr)) {
            fprintf(stderr, "colo: --model-title: %s\n", merr ? merr : "invalid model");
            config_free(cfg);
            return 2;
        }
    }
    if (cli_effort && !config_set_effort(cfg, cli_effort)) {
        fputs("Unknown effort. Expected: off, low, medium, or high.\n", stderr);
        config_free(cfg);
        return 2;
    }
    if (thoughts_opt == THOUGHTS_REQUIRED) {
        cfg->thoughts_protocol = true;
    } else if (thoughts_opt == THOUGHTS_OFF) {
        cfg->thoughts_protocol = false;
    }
    if (auto_title_opt == 0) {
        cfg->auto_title = false;
    } else if (auto_title_opt == 1) {
        cfg->auto_title = true;
    }

    char perr[256] = {0};
    ProtocolProfile *prof = build_profile_from_cli(
        cfg, print_prompt, root, load_default_packs, pack_dirs, pack_files, profile_path,
        agent_name, agent_role, packs_csv, enable_packs_csv, disable_packs_csv, enable_csv,
        disable_csv, thoughts_opt, status_opt, say_opt, perr, sizeof perr);
    if (!prof) {
        fprintf(stderr, "colo: profile error: %s\n", perr);
        config_free(cfg);
        return 2;
    }

    if (print_prompt) {
        g_autofree char *prompt = prompt_build(prof);
        fputs(prompt, stdout);
        profile_free(prof);
        config_free(cfg);
        return 0;
    }

    Session s;
    if (!session_open(&s, root, db)) {
        fprintf(stderr, "Colosseum: %s\n", s.error);
        session_close(&s);
        profile_free(prof);
        config_free(cfg);
        return 1;
    }
    theme_reload(s.path);
    mcp_reload(s.path);

    int code = 0;
    if (file) {
        code = replay(&s, file, finish, verbose);
        profile_free(prof);
    } else if (serve_mode) {
        ColoServerConfig sopts = {
            .host = srv_host,
            .port = srv_port,
            .api_only = api_only,
            .open_browser = open_browser,
            .auth_token = srv_token,
            .cors_origin = srv_cors,
            .web_dir = srv_web_dir,
        };
        char serr[256] = {0};
        ColoServer *srv = colo_server_new(&s, cfg, prof, &sopts, serr, sizeof serr);
        if (!srv) {
            fprintf(stderr, "colo serve: %s\n", serr);
            profile_free(prof);
            code = 1;
        } else {
            code = colo_server_run(srv);
            colo_server_free(srv);
            profile_free(prof);
        }
    } else if (stdio_mode) {
        code = run_stdio_backend(&s, cfg, prof);
    } else if (prompts->len > 0) {
        code = run_headless(&s, cfg, prof, prompts, compact_between, verbose, json_out);
    } else {
        code = run_tui(&s, cfg, prof, motion);
    }
    session_close(&s);
    mcp_shutdown_all();
    gladius_shutdown();
    config_free(cfg);

    g_autofree char *upd_stage = NULL;
    bool upd_strip_open = false;
    bool upd_is_tui = false;
    if (updater_take_pending_restart(&upd_stage, &upd_strip_open, &upd_is_tui)) {
        g_autofree char *rerr = NULL;
        if (!updater_execute_restart(upd_stage, upd_strip_open, upd_is_tui, &rerr)) {
            fprintf(stderr, "colo: update restart failed: %s\n", rerr ? rerr : "unknown error");
            return 1;
        }
        return 0;
    }
    return code;
}
