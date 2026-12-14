// The path the web app is served under: '' at the root of a site, or for
// example '/actual' when a build sets ACTUAL_BASE_PATH (see vite.config.mts)
// to run behind a reverse proxy at https://example.com/actual/.
export const APP_BASE_PATH = import.meta.env.BASE_URL.replace(/\/+$/, '');

// The address of the app, and of the sync server that serves it: the page's
// origin plus the base path, without a trailing slash.
export function getAppUrl(): string {
  return window.location.origin + APP_BASE_PATH;
}

// A path of this app as the router knows it, without the base path:
// '/actual/budget' becomes '/budget'.
export function stripBasePath(pathname: string): string {
  if (APP_BASE_PATH === '') {
    return pathname;
  }
  if (pathname === APP_BASE_PATH) {
    return '/';
  }
  if (pathname.startsWith(APP_BASE_PATH + '/')) {
    return pathname.slice(APP_BASE_PATH.length);
  }
  return pathname;
}
