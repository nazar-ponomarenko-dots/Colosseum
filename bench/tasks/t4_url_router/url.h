#pragma once
#include <stdbool.h>
#include <stddef.h>

// Percent-decode `src` into `dst` (size `dst_cap`). If `plus_as_space` is true, '+' becomes ' '.
// Returns false if an invalid % sequence is encountered or buffer is too small.
bool url_decode(const char *src, char *dst, size_t dst_cap, bool plus_as_space);

// Parse query string (e.g. "a=1&b=hello+world%21") and find decoded value for `key`.
// Returns true if key is found (writes decoded value into out_val).
bool url_query_get(const char *query, const char *key, char *out_val, size_t cap);
