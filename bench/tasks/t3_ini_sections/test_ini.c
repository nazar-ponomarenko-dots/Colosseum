#include "ini.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    const char *src =
        "[base]\n"
        "host = 0.0.0.0 ; bind all\n"
        "port = 8080\n"
        "tls = false\n"
        "[prod : base]\n"
        "tls = true\n";
    IniDoc *d = ini_parse(src);
    assert(strcmp(ini_get(d, "prod", "host"), "0.0.0.0") == 0);
    assert(ini_get_int(d, "prod", "port", -1) == 8080);
    assert(ini_get_bool(d, "prod", "tls", false) == true);
    ini_free(d);
    puts("public tests ok");
    return 0;
}
