#pragma once
#include <stdbool.h>
#include <stddef.h>

typedef struct {
    char **fields;
    size_t count;
} CsvRow;

typedef struct {
    CsvRow *rows;
    size_t count;
} CsvDoc;

// Parse full RFC-4180 CSV document.
// Rules:
// - Fields separated by ',', rows separated by '\n' or '\r\n'.
// - Quoted fields may contain commas, newlines, and escaped quotes ("").
// - Trailing empty fields (e.g. "a,b,") produce an empty string field.
// - Ignore a single final trailing newline at EOF (do not create an extra empty row).
// - Return false on malformed quotes (e.g. unclosed quote or stray quote in unquoted field).
bool csv_parse(const char *input, CsvDoc *out);
void csv_free(CsvDoc *doc);
