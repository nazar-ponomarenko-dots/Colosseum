#pragma once
#include <glib.h>
#include <stdbool.h>

typedef enum {
    INK,
    PANEL,
    RAISED,
    BORDER,
    MUTED,
    TEXT,
    ACCENT,
    ADDED,
    REMOVED,
    COMMENT,
    KEYWORD,
    FUNCTION,
    STRING,
    NUMBER,
    TYPE,
    HEADING,
    LINK,
    CODE,
    EMPHASIS,
    COLOR_COUNT
} Color;

typedef struct {
    const char *name;
    const char *id;
    bool is_light;
    int rgb[COLOR_COUNT];
} Theme;

extern const Theme themes[];
extern const int theme_count;

int theme_find(const char *name_or_id);
int theme_load(void);
int theme_load_or(int fallback);
bool theme_save(int index, GError **error);
int blend(int a, int b, double amount);
