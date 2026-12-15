#include "ini.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    const char *src =
        "[root]\n"
        "a = 10 # trailing comment\n"
        "b = \"hello # not a comment ; still quoted\" ; real comment\n"
        "flag_y = YES\n"
        "flag_n = Off\n"
        "bad_int = 12abc\n"
        "[mid : root]\n"
        "a = 20\n"
        "c = -42\n"
        "[leaf : mid]\n"
        "d = on\n"
        "[cyc1 : cyc2]\n"
        "k = 1\n"
        "[cyc2 : cyc1]\n"
        "m = 2\n";
    IniDoc *d = ini_parse(src);
    assert(d != NULL);

    // Multi-level inheritance & override
    assert(ini_get_int(d, "leaf", "a", 0) == 20);
    assert(ini_get_int(d, "leaf", "c", 0) == -42);
    assert(strcmp(ini_get(d, "leaf", "b"), "hello # not a comment ; still quoted") == 0);
    assert(ini_get_bool(d, "leaf", "flag_y", false) == true);
    assert(ini_get_bool(d, "leaf", "flag_n", true) == false);
    assert(ini_get_bool(d, "leaf", "d", false) == true);

    // Strict int fallback
    assert(ini_get_int(d, "leaf", "bad_int", 99) == 99);
    assert(ini_get_int(d, "leaf", "missing", 77) == 77);
    assert(ini_get_bool(d, "leaf", "bad_int", true) == true);

    // Cycle safety (must terminate and return NULL for missing key, value for existing key)
    assert(ini_get_int(d, "cyc1", "k", 0) == 1);
    assert(ini_get_int(d, "cyc1", "m", 0) == 2);
    assert(ini_get(d, "cyc1", "nonexistent") == NULL);

    ini_free(d);
    puts("HIDDEN_PASS");
    return 0;
}
