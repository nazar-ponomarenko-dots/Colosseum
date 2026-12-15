#include "expr.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>

static void assert_near(double a, double b) {
    assert(fabs(a - b) < 1e-6);
}

int main(void) {
    double r = 0;
    assert(expr_eval("2 + 3 * 4", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 14.0);
    assert(expr_eval("2 ^ 3 ^ 2", NULL, 0, &r) == EXPR_OK);
    assert_near(r, 512.0);
    ExprVar vars[] = {{"x", 5.0}};
    assert(expr_eval("x * 2 - 3", vars, 1, &r) == EXPR_OK);
    assert_near(r, 7.0);
    puts("public tests ok");
    return 0;
}
