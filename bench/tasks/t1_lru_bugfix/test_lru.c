#include "lru.h"
#include <assert.h>
#include <stdio.h>

int main(void) {
    LruCache *c = lru_new(2);
    assert(lru_put(c, "a", 1));
    assert(lru_put(c, "b", 2));
    // Updating "a" should mark it as most recently used, so "b" is evicted next.
    assert(lru_put(c, "a", 10));
    assert(lru_put(c, "c", 3));
    int v = 0;
    assert(lru_get(c, "a", &v) && v == 10);
    assert(!lru_get(c, "b", &v));
    assert(lru_del(c, "a"));
    assert(lru_size(c) == 1);
    lru_free(c);
    puts("public tests ok");
    return 0;
}
