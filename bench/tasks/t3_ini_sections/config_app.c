#include "ini.h"
#include <stdio.h>
#include <string.h>

typedef struct {
    const char *host;
    int port;
    bool tls;
} ServerCfg;

ServerCfg load_server_cfg(const IniDoc *doc, const char *env_section) {
    ServerCfg cfg;
    const char *h = ini_get(doc, env_section, "host");
    cfg.host = h ? h : "127.0.0.1";
    cfg.port = ini_get_int(doc, env_section, "port", 8080);
    cfg.tls = ini_get_bool(doc, env_section, "tls", false);
    return cfg;
}
