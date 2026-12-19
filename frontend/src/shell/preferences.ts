const PREF_KEY = "wf-outline-view-v2";
interface Preferences {
  current: string;
  show: boolean;
  recent: string[];
  expanded: Set<string>;
  md: boolean;
}
export function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY));
  } catch {
    return null;
  }
}
export function savePreferences(
  app: Preferences & { message: (text: string) => void },
) {
  try {
    localStorage.setItem(
      PREF_KEY,
      JSON.stringify({
        current: app.current,
        show: app.show,
        recent: app.recent,
        expanded: [...app.expanded],
        md: app.md,
      }),
    );
  } catch {
    app.message("浏览偏好保存失败");
  }
}
