const comparable = (value) => {
  if (value instanceof Date) return { type: 'timestamp', value: value.getTime() };
  if (typeof value?.toMillis === 'function') return { type: 'timestamp', value: value.toMillis() };
  if (value && typeof value === 'object' && Number.isFinite(value._seconds)) return { type: 'timestamp', value: value._seconds * 1000 + (value._nanoseconds || 0) / 1e6 };
  return { type: typeof value, value };
};
exports.matchesFirestore = (actual, operation, expected) => {
  if (operation === 'in') return expected.some((item) => exports.matchesFirestore(actual, '==', item));
  const left = comparable(actual), right = comparable(expected);
  if (left.type !== right.type) return false;
  if (operation === '==') return left.value === right.value;
  if (operation === '>=') return left.value >= right.value;
  if (operation === '<') return left.value < right.value;
  if (operation === '>') return left.value > right.value;
  if (operation === '<=') return left.value <= right.value;
  throw new Error('Unsupported fixture comparison: ' + operation);
};
