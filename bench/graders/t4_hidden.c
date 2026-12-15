#include "router.h"
#include "url.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    char buf[64];
    assert(url_decode("hello+world%20%2F%3F", buf, sizeof buf, true));
    assert(strcmp(buf, "hello world /?") == 0);
    assert(url_decode("a+b%2B", buf, sizeof buf, false));
    assert(strcmp(buf, "a+b+") == 0);
    assert(!url_decode("bad%2", buf, sizeof buf, false));
    assert(!url_decode("bad%ZZ", buf, sizeof buf, false));

    assert(url_query_get("foo=1&bar=two+words&baz=3%264", "bar", buf, sizeof buf));
    assert(strcmp(buf, "two words") == 0);
    assert(url_query_get("foo=1&bar=two+words&baz=3%264", "baz", buf, sizeof buf));
    assert(strcmp(buf, "3&4") == 0);
    assert(!url_query_get("foo=1&foobar=2", "foob", buf, sizeof buf));

    Router *r = router_new();
    // Register wildcard and param BEFORE static to verify priority ordering!
    router_add(r, "GET", "/files/*path", 10);
    router_add(r, "GET", "/users/:id/posts/:pid", 20);
    router_add(r, "GET", "/users/:id", 21);
    router_add(r, "GET", "/users/admin", 22);
    router_add(r, "POST", "/users/:id", 23);

    RouteMatch m;
    // Static wins over :param even when registered after
    assert(router_match(r, "GET", "/users/admin", &m) && m.handler_id == 22);
    // Method isolation
    assert(router_match(r, "POST", "/users/admin", &m) && m.handler_id == 23);
    assert(strcmp(route_match_param(&m, "id"), "admin") == 0);
    // Multi-param with percent-decoding & query stripping
    assert(router_match(r, "GET", "/users/john%20doe/posts/99?sort=asc", &m) && m.handler_id == 20);
    assert(strcmp(route_match_param(&m, "id"), "john doe") == 0);
    assert(strcmp(route_match_param(&m, "pid"), "99") == 0);
    // Wildcard suffix
    assert(router_match(r, "GET", "/files/a/b/c.txt?dl=1", &m) && m.handler_id == 10);
    assert(strcmp(route_match_param(&m, "path"), "a/b/c.txt") == 0);
    // Non-match
    assert(!router_match(r, "DELETE", "/users/1", &m));
    assert(!router_match(r, "GET", "/users/1/extra", &m));

    router_free(r);
    puts("HIDDEN_PASS");
    return 0;
}
