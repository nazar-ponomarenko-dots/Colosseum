#include "url.h"
#include <string.h>

static int hex_val(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

bool url_decode(const char *src, char *dst, size_t dst_cap, bool plus_as_space) {
    if (!src || !dst || dst_cap == 0) {
        return false;
    }
    size_t out = 0;
    for (size_t i = 0; src[i] != '\0'; i++) {
        if (out + 1 >= dst_cap) {
            return false;
        }
        if (src[i] == '%') {
            int hi = hex_val(src[i + 1]);
            int lo = hex_val(src[i + 2]);
            if (hi < 0 || lo < 0) {
                return false;
            }
            dst[out++] = (char)((hi << 4) | lo);
            i += 2;
        } else if (src[i] == '+' && plus_as_space) {
            dst[out++] = '+';
        } else {
            dst[out++] = src[i];
        }
    }
    dst[out] = '\0';
    return true;
}

bool url_query_get(const char *query, const char *key, char *out_val, size_t cap) {
    (void)query;
    (void)key;
    (void)out_val;
    (void)cap;
    return false;
}
