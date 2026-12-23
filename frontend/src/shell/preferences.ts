import { prefKey } from "../infrastructure/account.ts";
interface Preferences {
  current: string;
  show: boolean;
  recent: string[];
  expanded: Set<string>;
  md: boolean;
}
export function readPreferences() {
  try {
    return JSON.parse(localStorage.getItem(prefKey()));
  } catch {
    return null;
  }
}
export function savePreferences(
  app: Preferences & { message: (text: string) => void },
) {
  try {
    localStorage.setItem(
      prefKey(),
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
