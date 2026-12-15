#include "csv.h"
#include <stdlib.h>

bool csv_parse(const char *input, CsvDoc *out) {
    (void)input;
    if (out) {
        out->rows = NULL;
        out->count = 0;
    }
    return false;
}

void csv_free(CsvDoc *doc) {
    if (!doc) {
        return;
    }
    for (size_t i = 0; i < doc->count; i++) {
        for (size_t j = 0; j < doc->rows[i].count; j++) {
            free(doc->rows[i].fields[j]);
        }
        free(doc->rows[i].fields);
    }
    free(doc->rows);
    doc->rows = NULL;
    doc->count = 0;
}
