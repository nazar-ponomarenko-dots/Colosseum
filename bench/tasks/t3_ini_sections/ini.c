#include "ini.h"
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    char *section;
    char *key;
    char *val;
} Entry;

struct IniDoc {
    Entry *entries;
    size_t count;
};

static char *trim_dup(const char *s, size_t n) {
    while (n > 0 && isspace((unsigned char)*s)) {
        s++;
        n--;
    }
    while (n > 0 && isspace((unsigned char)s[n - 1])) {
        n--;
    }
    char *out = malloc(n + 1);
    if (!out) {
        return NULL;
    }
    memcpy(out, s, n);
    out[n] = '\0';
    return out;
}

IniDoc *ini_parse(const char *text) {
    IniDoc *doc = calloc(1, sizeof *doc);
    if (!doc || !text) {
        return doc;
    }
    char *cur_sec = strdup("");
    const char *p = text;
    while (*p) {
        const char *nl = strchr(p, '\n');
        size_t len = nl ? (size_t)(nl - p) : strlen(p);
        if (len > 0 && p[len - 1] == '\r') {
            len--;
        }
        char *line = trim_dup(p, len);
        if (line && line[0] != '\0' && line[0] != ';' && line[0] != '#') {
            if (line[0] == '[' && line[strlen(line) - 1] == ']') {
                free(cur_sec);
                cur_sec = trim_dup(line + 1, strlen(line) - 2);
            } else {
                char *eq = strchr(line, '=');
                if (eq) {
                    char *k = trim_dup(line, (size_t)(eq - line));
                    char *v = trim_dup(eq + 1, strlen(eq + 1));
                    doc->entries = realloc(doc->entries, (doc->count + 1) * sizeof(Entry));
                    doc->entries[doc->count++] = (Entry){strdup(cur_sec), k, v};
                }
            }
        }
        free(line);
        p = nl ? nl + 1 : p + strlen(p);
    }
    free(cur_sec);
    return doc;
}

void ini_free(IniDoc *doc) {
    if (!doc) {
        return;
    }
    for (size_t i = 0; i < doc->count; i++) {
        free(doc->entries[i].section);
        free(doc->entries[i].key);
        free(doc->entries[i].val);
    }
    free(doc->entries);
    free(doc);
}

const char *ini_get(const IniDoc *doc, const char *section, const char *key) {
    if (!doc || !section || !key) {
        return NULL;
    }
    for (size_t i = doc->count; i > 0; i--) {
        if (strcmp(doc->entries[i - 1].section, section) == 0 &&
            strcmp(doc->entries[i - 1].key, key) == 0) {
            return doc->entries[i - 1].val;
        }
    }
    return NULL;
}

int ini_get_int(const IniDoc *doc, const char *section, const char *key, int fallback) {
    (void)doc;
    (void)section;
    (void)key;
    return fallback;
}

bool ini_get_bool(const IniDoc *doc, const char *section, const char *key, bool fallback) {
    (void)doc;
    (void)section;
    (void)key;
    return fallback;
}
