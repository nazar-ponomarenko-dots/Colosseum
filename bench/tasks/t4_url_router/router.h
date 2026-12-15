#pragma once
#include <stdbool.h>
#include <stddef.h>

#define MAX_PARAMS 8

typedef struct {
    char name[32];
    char value[128];
} RouteParam;

typedef struct {
    int handler_id;
    RouteParam params[MAX_PARAMS];
    size_t param_count;
} RouteMatch;

typedef struct Router Router;

Router *router_new(void);
void router_free(Router *r);
bool router_add(Router *r, const char *method, const char *pattern, int handler_id);

// Match `method` and `raw_path` (may include "?query", ignore query when matching path segments).
// Priority: exact static segment > `:param` segment > `*wildcard` trailing catch-all.
// Percent-decode `:param` values (plus_as_space = false).
bool router_match(const Router *r, const char *method, const char *raw_path, RouteMatch *out);
const char *route_match_param(const RouteMatch *m, const char *name);
