/**
 * Règles ESLint maison de sécurité (§5.6, §1).
 * - no-sql-concat : SQL construit dynamiquement dans prepare/exec/run/get/all (injection).
 * - no-async-in-tx : fonction asynchrone ou `await` dans un `withTx` (transaction synchrone).
 */

const SQL_METHODS = new Set(['prepare', 'exec', 'run', 'get', 'all', 'iterate']);

/** Vrai si l'expression construit une chaîne à partir de valeurs (concaténation ou gabarit). */
function isDynamicString(node) {
  if (!node) return false;
  if (node.type === 'TemplateLiteral') return node.expressions.length > 0;
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return (
      isStringish(node.left) ||
      isStringish(node.right) ||
      isDynamicString(node.left) ||
      isDynamicString(node.right)
    );
  }
  if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
    const name = node.callee.property.type === 'Identifier' ? node.callee.property.name : '';
    if (name === 'concat' || name === 'join' || name === 'replace' || name === 'replaceAll')
      return true;
  }
  return false;
}

function isStringish(node) {
  return (
    (node.type === 'Literal' && typeof node.value === 'string') || node.type === 'TemplateLiteral'
  );
}

const noSqlConcat = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Interdit le SQL construit dynamiquement (requêtes préparées uniquement)',
    },
    schema: [],
    messages: {
      dynamic:
        'SQL dynamique interdit dans {{method}}() : utilisez des paramètres ? ou :nom et des listes blanches.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return;
        if (!SQL_METHODS.has(callee.property.name)) return;
        const first = node.arguments[0];
        if (isDynamicString(first)) {
          context.report({
            node: first,
            messageId: 'dynamic',
            data: { method: callee.property.name },
          });
        }
      },
    };
  },
};

function isWithTxCall(node) {
  const c = node.callee;
  return (
    (c.type === 'Identifier' && c.name === 'withTx') ||
    (c.type === 'MemberExpression' &&
      c.property.type === 'Identifier' &&
      c.property.name === 'withTx')
  );
}

const noAsyncInTx = {
  meta: {
    type: 'problem',
    docs: { description: 'Une transaction withTx doit être synchrone (aucun await)' },
    schema: [],
    messages: {
      asyncFn: 'withTx() exige une fonction synchrone (node:sqlite, BEGIN IMMEDIATE).',
      awaitInTx: 'await interdit dans une transaction withTx().',
    },
  },
  create(context) {
    const txFunctions = new Set();
    return {
      CallExpression(node) {
        if (!isWithTxCall(node)) return;
        const fn = node.arguments[0];
        if (fn && (fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression')) {
          if (fn.async) context.report({ node: fn, messageId: 'asyncFn' });
          txFunctions.add(fn);
        }
      },
      AwaitExpression(node) {
        // Remonte jusqu'à la fonction englobante la plus proche.
        let p = node.parent;
        while (
          p &&
          p.type !== 'ArrowFunctionExpression' &&
          p.type !== 'FunctionExpression' &&
          p.type !== 'FunctionDeclaration'
        ) {
          p = p.parent;
        }
        if (p && txFunctions.has(p)) context.report({ node, messageId: 'awaitInTx' });
      },
    };
  },
};

export default {
  meta: { name: 'gestion-stock-local' },
  rules: { 'no-sql-concat': noSqlConcat, 'no-async-in-tx': noAsyncInTx },
};
