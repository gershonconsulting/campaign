const homeSections = new Set([
  '',
  '#',
  '#campaign-main',
  '#campaign-features',
  '#campaign-ecosystem',
  '#campaign-access',
]);

export function isAuthReturn({ search, hash }: Pick<Location, 'search' | 'hash'>) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  return (
    query.has('code') ||
    query.has('error_code') ||
    query.has('error_description') ||
    fragment.has('access_token') ||
    fragment.has('error_code') ||
    fragment.has('error_description')
  );
}

export function isHomeRoute(location: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  return location.pathname === '/' && homeSections.has(location.hash) && !isAuthReturn(location);
}
