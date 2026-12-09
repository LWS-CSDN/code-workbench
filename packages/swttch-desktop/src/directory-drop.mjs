export function subscribeDirectoryDrops(target, callback) {
  const listener = event => {
    if (Array.isArray(event.detail) && event.detail.every(path => typeof path === 'string')) callback(event.detail);
  };
  target.addEventListener('swttch-directory-drop', listener);
  return () => target.removeEventListener('swttch-directory-drop', listener);
}
