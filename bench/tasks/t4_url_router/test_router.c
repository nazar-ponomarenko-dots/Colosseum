#include "router.h"
#include "url.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    Router *r = router_new();
    router_add(r, "GET", "/users/:id", 1);
    router_add(r, "GET", "/users/me", 2);
    RouteMatch m;
    assert(router_match(r, "GET", "/users/me", &m) && m.handler_id == 2);
    assert(router_match(r, "GET", "/users/42?tab=posts", &m) && m.handler_id == 1);
    assert(strcmp(route_match_param(&m, "id"), "42") == 0);

    char val[64];
    assert(url_query_get("a=1&msg=hello+world%21", "msg", val, sizeof val));
    assert(strcmp(val, "hello world!") == 0);
    router_free(r);
    puts("public tests ok");
    return 0;
}
