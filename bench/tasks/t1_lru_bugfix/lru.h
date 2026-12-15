#pragma once
#include <stdbool.h>
#include <stddef.h>

typedef struct LruCache LruCache;

LruCache *lru_new(size_t capacity);
void lru_free(LruCache *c);
bool lru_put(LruCache *c, const char *key, int value);
bool lru_get(LruCache *c, const char *key, int *out_value);
bool lru_del(LruCache *c, const char *key);
size_t lru_size(const LruCache *c);
