#include "lru.h"
#include <assert.h>
#include <stdio.h>

int main(void) {
    // 1. Capacity 0 returns NULL
    assert(lru_new(0) == NULL);

    // 2. Capacity 1 eviction & repeated puts
    LruCache *c1 = lru_new(1);
    int v = 0;
    assert(lru_put(c1, "k1", 100));
    assert(lru_size(c1) == 1);
    assert(lru_put(c1, "k2", 200));
    assert(lru_size(c1) == 1);
    assert(!lru_get(c1, "k1", &v));
    assert(lru_get(c1, "k2", &v) && v == 200);
    assert(lru_put(c1, "k3", 300));
    assert(lru_get(c1, "k3", &v) && v == 300);
    assert(lru_del(c1, "k3"));
    assert(lru_size(c1) == 0);
    assert(lru_put(c1, "k4", 400));
    assert(lru_get(c1, "k4", &v) && v == 400);
    lru_free(c1);

    // 3. Hash collision chain integrity (>16 buckets -> guaranteed collisions)
    LruCache *c2 = lru_new(64);
    char kbuf[32];
    for (int i = 0; i < 64; i++) {
        snprintf(kbuf, sizeof kbuf, "key_%03d", i);
        assert(lru_put(c2, kbuf, i * 10));
    }
    assert(lru_size(c2) == 64);
    for (int i = 0; i < 64; i += 2) {
        snprintf(kbuf, sizeof kbuf, "key_%03d", i);
        assert(lru_del(c2, kbuf));
    }
    assert(lru_size(c2) == 32);
    for (int i = 1; i < 64; i += 2) {
        snprintf(kbuf, sizeof kbuf, "key_%03d", i);
        assert(lru_get(c2, kbuf, &v) && v == i * 10);
    }
    for (int i = 0; i < 64; i += 2) {
        snprintf(kbuf, sizeof kbuf, "key_%03d", i);
        assert(!lru_get(c2, kbuf, &v));
    }

    // 4. Update promotion & eviction stress
    LruCache *c3 = lru_new(3);
    assert(lru_put(c3, "x", 1));
    assert(lru_put(c3, "y", 2));
    assert(lru_put(c3, "z", 3));
    assert(lru_put(c3, "x", 11)); // order: x, z, y
    assert(lru_put(c3, "w", 4));  // evicts y -> order: w, x, z
    assert(!lru_get(c3, "y", &v));
    assert(lru_get(c3, "x", &v) && v == 11);
    assert(lru_get(c3, "z", &v) && v == 3);
    assert(lru_get(c3, "w", &v) && v == 4);
    lru_free(c3);
    lru_free(c2);

    // 5. Stress test 2000 ops
    LruCache *c4 = lru_new(32);
    for (int i = 0; i < 2000; i++) {
        snprintf(kbuf, sizeof kbuf, "item_%d", i % 50);
        assert(lru_put(c4, kbuf, i));
        assert(lru_size(c4) <= 32);
    }
    assert(lru_size(c4) == 32);
    lru_free(c4);

    puts("HIDDEN_PASS");
    return 0;
}
