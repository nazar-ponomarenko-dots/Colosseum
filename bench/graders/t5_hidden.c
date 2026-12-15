#include "expr.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>

static void assert_near(double a, double b) {
    assert(fabs(a - b) < 1e-6);
}

int main(void) {
    double r = 0;
    ExprVar vars[] = {{"x", 3.0}, {"y_2", 4.5}, {"pi", 3.14159}};

    assert(expr_eval("1 + 2 * 3 - 4 / 2", NULL, 0, &r) == EXPR_OK && fabs(r - 5.0) < 1e-6);
    assert(expr_eval("(1 + 2) * (3 + 4)", NULL, 0, &r) == EXPR_OK && fabs(r - 21.0) < 1e-6);
    assert(expr_eval("2 ^ 3 ^ 2", NULL, 0, &r) == EXPR_OK && fabs(r - 512.0) < 1e-6);
    assert(expr_eval("-2 ^ 2", NULL, 0, &r) == EXPR_OK);
    assert_near(r, -4.0);
    assert(expr_eval("(-2) ^ 2", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 4.0);
    assert(expr_eval("--5 + +3", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 8.0);
    assert(expr_eval("10 % 3 + .5", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 1.5);
    assert(expr_eval("2 ^ -3", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 0.125);
    assert(expr_eval("x * y_2 + pi", vars, 3, &r) == EXPR_OK);
    assert_near(r, 3.0 * 4.5 + 3.14159);

    // Errors
    assert(expr_eval("", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("   ", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("(1 + 2", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("1 + 2)", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("1 + * 2", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("1 2", NULL, 0, &r) == EXPR_ERR_SYNTAX);
    assert(expr_eval("10 / (5 - 5)", NULL, 0, &r) == EXPR_ERR_DIV_ZERO);
    assert(expr_eval("10 % 0", NULL, 0, &r) == EXPR_ERR_DIV_ZERO);
    assert(expr_eval("unknown_var + 1", vars, 3, &r) == EXPR_ERR_UNKNOWN_VAR);

    puts("HIDDEN_PASS");
    return 0;
}
