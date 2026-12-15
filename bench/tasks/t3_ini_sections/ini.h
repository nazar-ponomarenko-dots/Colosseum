#pragma once
#include <stdbool.h>

typedef struct IniDoc IniDoc;

IniDoc *ini_parse(const char *text);
void ini_free(IniDoc *doc);

// Lookup key in section (if section inherits via `[child : parent]`, walk parent chain with cycle protection).
const char *ini_get(const IniDoc *doc, const char *section, const char *key);

// Typed getters (return fallback if key missing or invalid):
// ini_get_int: strict base-10 integer parsing (entire trimmed value must be a valid integer).
// ini_get_bool: true/yes/on/1 => true; false/no/off/0 => false (case-insensitive).
int ini_get_int(const IniDoc *doc, const char *section, const char *key, int fallback);
bool ini_get_bool(const IniDoc *doc, const char *section, const char *key, bool fallback);
