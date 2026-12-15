#include "csv.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    CsvDoc doc = {0};
    assert(csv_parse("a,b,c\n1,2,3\n", &doc));
    assert(doc.count == 2);
    assert(doc.rows[0].count == 3);
    assert(strcmp(doc.rows[0].fields[0], "a") == 0);
    assert(strcmp(doc.rows[1].fields[2], "3") == 0);
    csv_free(&doc);
    puts("public tests ok");
    return 0;
}
