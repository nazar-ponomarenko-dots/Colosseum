#include "lru.h"
#include <stdlib.h>
#include <string.h>

#define BUCKETS 16

typedef struct Node {
    char *key;
    int value;
    struct Node *prev;
    struct Node *next;
    struct Node *hnext;
} Node;

struct LruCache {
    size_t cap;
    size_t size;
    Node *head;
    Node *tail;
    Node *table[BUCKETS];
};

static size_t hash_key(const char *s) {
    size_t h = 5381;
    while (*s) {
        h = ((h << 5) + h) ^ (unsigned char)*s++;
    }
    return h % BUCKETS;
}

static Node *find_node(LruCache *c, const char *key) {
    Node *n = c->table[hash_key(key)];
    while (n) {
        if (strcmp(n->key, key) == 0) {
            return n;
        }
        n = n->hnext;
    }
    return NULL;
}

static void list_remove(LruCache *c, Node *n) {
    if (n->prev) {
        n->prev->next = n->next;
    } else {
        c->head = n->next;
    }
    if (n->next) {
        n->next->prev = n->prev;
    } else {
        c->tail = n->prev;
    }
    n->prev = NULL;
    n->next = NULL;
}

static void list_push_front(LruCache *c, Node *n) {
    n->prev = NULL;
    n->next = c->head;
    if (c->head) {
        c->head->prev = n;
    }
    c->head = n;
    if (!c->tail) {
        c->tail = n;
    }
}

static void hash_remove(LruCache *c, Node *target) {
    size_t b = hash_key(target->key);
    Node *cur = c->table[b];
    if (cur == target) {
        c->table[b] = cur->hnext;
        return;
    }
    while (cur && cur->hnext) {
        if (cur->hnext == target) {
            cur->hnext = NULL;
            return;
        }
        cur = cur->hnext;
    }
}

LruCache *lru_new(size_t capacity) {
    if (capacity == 0) {
        return NULL;
    }
    LruCache *c = calloc(1, sizeof *c);
    if (!c) {
        return NULL;
    }
    c->cap = capacity;
    return c;
}

void lru_free(LruCache *c) {
    if (!c) {
        return;
    }
    Node *n = c->head;
    while (n) {
        Node *next = n->next;
        free(n->key);
        free(n);
        n = next;
    }
    free(c);
}

bool lru_get(LruCache *c, const char *key, int *out_value) {
    if (!c || !key) {
        return false;
    }
    Node *n = find_node(c, key);
    if (!n) {
        return false;
    }
    list_remove(c, n);
    list_push_front(c, n);
    if (out_value) {
        *out_value = n->value;
    }
    return true;
}

bool lru_put(LruCache *c, const char *key, int value) {
    if (!c || !key) {
        return false;
    }
    Node *existing = find_node(c, key);
    if (existing) {
        existing->value = value;
        return true;
    }
    if (c->size >= c->cap) {
        Node *victim = c->tail;
        c->tail = victim->prev;
        if (c->tail) {
            c->tail->next = NULL;
        }
        hash_remove(c, victim);
        free(victim->key);
        free(victim);
        c->size--;
    }
    Node *n = calloc(1, sizeof *n);
    if (!n) {
        return false;
    }
    n->key = strdup(key);
    if (!n->key) {
        free(n);
        return false;
    }
    n->value = value;
    size_t b = hash_key(key);
    n->hnext = c->table[b];
    c->table[b] = n;
    list_push_front(c, n);
    c->size++;
    return true;
}

bool lru_del(LruCache *c, const char *key) {
    if (!c || !key) {
        return false;
    }
    Node *n = find_node(c, key);
    if (!n) {
        return false;
    }
    list_remove(c, n);
    hash_remove(c, n);
    free(n->key);
    free(n);
    return true;
}

size_t lru_size(const LruCache *c) {
    return c ? c->size : 0;
}
