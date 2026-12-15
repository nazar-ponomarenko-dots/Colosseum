#include "csv.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    CsvDoc d = {0};

    // 1. Empty input -> 0 rows
    assert(csv_parse("", &d));
    assert(d.count == 0);
    csv_free(&d);

    // 2. Quoted fields with commas, escaped quotes, embedded newlines, CRLF
    const char *complex =
        "name,bio,note\r\n"
        "\"Doe, Jane\",\"She said \"\"hi\"\"\",\"line1\nline2\"\r\n"
        "bob,,\r\n";
    assert(csv_parse(complex, &d));
    assert(d.count == 3);
    assert(d.rows[0].count == 3);
    assert(strcmp(d.rows[0].fields[0], "name") == 0);
    assert(strcmp(d.rows[0].fields[2], "note") == 0);

    assert(d.rows[1].count == 3);
    assert(strcmp(d.rows[1].fields[0], "Doe, Jane") == 0);
    assert(strcmp(d.rows[1].fields[1], "She said \"hi\"") == 0);
    assert(strcmp(d.rows[1].fields[2], "line1\nline2") == 0);

    assert(d.rows[2].count == 3);
    assert(strcmp(d.rows[2].fields[0], "bob") == 0);
    assert(strcmp(d.rows[2].fields[1], "") == 0);
    assert(strcmp(d.rows[2].fields[2], "") == 0);
    csv_free(&d);

    // 3. No trailing newline + empty quoted field
    assert(csv_parse("\"\",x,\"\"\"\"", &d));
    assert(d.count == 1);
    assert(d.rows[0].count == 3);
    assert(strcmp(d.rows[0].fields[0], "") == 0);
    assert(strcmp(d.rows[0].fields[1], "x") == 0);
    assert(strcmp(d.rows[0].fields[2], "\"") == 0);
    csv_free(&d);

    // 4. Malformed unclosed quote must return false
    assert(!csv_parse("a,\"unclosed\n", &d));
    csv_free(&d);

    // 5. Stray text after closing quote must return false
    assert(!csv_parse("\"abc\"def,g\n", &d));
    csv_free(&d);

    // 6. Quote inside unquoted field must return false
    assert(!csv_parse("ab\"cd,e\n", &d));
    csv_free(&d);

    puts("HIDDEN_PASS");
    return 0;
}
