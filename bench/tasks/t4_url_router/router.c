#include "router.h"
#include "url.h"
#include <stdlib.h>
#include <string.h>

typedef struct {
    char *method;
    char *pattern;
    int handler_id;
} Route;

struct Router {
    Route *routes;
    size_t count;
};

Router *router_new(void) {
    return calloc(1, sizeof(Router));
}

void router_free(Router *r) {
    if (!r) return;
    for (size_t i = 0; i < r->count; i++) {
        free(r->routes[i].method);
        free(r->routes[i].pattern);
    }
    free(r->routes);
    free(r);
}

bool router_add(Router *r, const char *method, const char *pattern, int handler_id) {
    if (!r || !method || !pattern) return false;
    Route *nr = realloc(r->routes, (r->count + 1) * sizeof(Route));
    if (!nr) return false;
    r->routes = nr;
    r->routes[r->count++] = (Route){strdup(method), strdup(pattern), handler_id};
    return true;
}

bool router_match(const Router *r, const char *method, const char *raw_path, RouteMatch *out) {
    if (!r || !method || !raw_path || !out) return false;
    memset(out, 0, sizeof *out);
    for (size_t i = 0; i < r->count; i++) {
        if (strcmp(r->routes[i].method, method) == 0 &&
            strcmp(r->routes[i].pattern, raw_path) == 0) {
            out->handler_id = r->routes[i].handler_id;
            return true;
        }
    }
    return false;
}

const char *route_match_param(const RouteMatch *m, const char *name) {
    if (!m || !name) return NULL;
    for (size_t i = 0; i < m->param_count; i++) {
        if (strcmp(m->params[i].name, name) == 0) {
            return m->params[i].value;
        }
    }
    return NULL;
}
