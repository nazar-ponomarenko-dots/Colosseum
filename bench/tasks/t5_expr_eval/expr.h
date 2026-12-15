#pragma once
#include <stddef.h>

typedef enum {
    EXPR_OK = 0,
    EXPR_ERR_SYNTAX,
    EXPR_ERR_DIV_ZERO,
    EXPR_ERR_UNKNOWN_VAR,
} ExprStatus;

typedef struct {
    const char *name;
    double value;
} ExprVar;

// Evaluate arithmetic expression with:
// - Floating-point numbers (e.g. 3.14, .5, 42)
// - Variables matched by [A-Za-z_][A-Za-z0-9_]* looked up in `vars[0..var_count-1]`
// - Operators with standard precedence:
//     1. Parentheses (...)
//     2. Unary +, -  (right-recursive; note: `-2^2 == -(2^2) == -4`)
//     3. Exponentiation `^` (right-associative: `2^3^2 == 2^(3^2) == 512`)
//     4. `*`, `/`, `%` (left-associative; `%` uses fmod; div/mod by 0 -> EXPR_ERR_DIV_ZERO)
//     5. `+`, `-` (left-associative)
// Returns EXPR_OK and writes result to *out on success, or an error status on failure.
ExprStatus expr_eval(const char *input, const ExprVar *vars, size_t var_count, double *out);
