export function legacy() {
  const n = (t, c = [], props = {}) => ({
      id: Math.random().toString(36).slice(2),
      t,
      c,
      ...props,
    }),
    task = (t, done = false) => n(t, [], { task: true, done }),
    fold = (t, ...items) =>
      n(
        t,
        items.map((a) => n(a)),
        { fold: true },
      ),
    section = (t, c) => n(t, c, { bold: true });
  let root = n("首页", [
    n(
      "📥  收件箱",
      [n("查一下周末可用的铁路通票"), n("收集新工作室的设计参考")],
      { fold: true },
    ),
    n("我的工作区", [
      section("☀️  今天", [
        task("检查首页线框图  #设计"),
        task("向团队同步项目进度  #工作"),
        task("去冲印店取胶卷"),
        task("订火车票", true),
      ]),
      section("🚀  项目", [
        n(
          "网站改版",
          [
            n("收集灵感，制作情绪板"),
            n("画出网站导航流程"),
            n("制作可交互原型  #下一步"),
          ],
          { note: "让访客更容易了解工作室，浏览精选作品。" },
        ),
        fold("《田野笔记》通讯", "起草十二月刊", "挑选封面照片"),
        fold("京都旅行", "住宿备选", "咖啡馆", "列车时刻表"),
      ]),
      section("📚  资料库", [
        fold("阅读清单", "《创意行为》", "《观看之道》"),
        fold("设计灵感", "字体与排版", "杂志版式"),
        fold("工具与链接", "配色方案", "图标集"),
      ]),
      n("🗄️  归档", [n("往期项目"), n("十一月笔记")], {
        fold: true,
        bold: true,
      }),
    ]),
    fold("🌱  个人", "日记", "健康", "食谱"),
    fold("📅  日历", "本周计划", "近期活动"),
  ]);
  root.id = "home";
  root.c[1].c[0].star =
    root.c[1].c[1].c[0].star =
    root.c[1].c[2].c[0].star =
      true;
  let key = "wf-demo-1212-v1",
    state;
  state = JSON.parse(localStorage.getItem(key));
  // 旧版示例只在原位置且文字未改时翻译，保留新增节点和自定义文字。
  if (state?.root && !state.locale) {
    const original = new Map([
      ["首页", "Home"],
      ["📥  收件箱", "📥  Inbox"],
      ["查一下周末可用的铁路通票", "Look into train passes for the weekend"],
      ["收集新工作室的设计参考", "Collect references for the new studio"],
      ["我的工作区", "My Workspace"],
      ["☀️  今天", "☀️  Today"],
      ["检查首页线框图  #设计", "Review the homepage wireframes  #design"],
      ["向团队同步项目进度  #工作", "Send project update to the team  #work"],
      ["去冲印店取胶卷", "Pick up film from the lab"],
      ["订火车票", "Book train tickets"],
      ["🚀  项目", "🚀  Projects"],
      ["网站改版", "Website redesign"],
      ["收集灵感，制作情绪板", "Gather inspiration and moodboard references"],
      ["画出网站导航流程", "Sketch the navigation flow"],
      ["制作可交互原型  #下一步", "Prepare a clickable prototype  #next"],
      [
        "让访客更容易了解工作室，浏览精选作品。",
        "A simpler home for our studio and selected work.",
      ],
      ["《田野笔记》通讯", "Field Notes newsletter"],
      ["起草十二月刊", "Draft the December issue"],
      ["挑选封面照片", "Choose cover photo"],
      ["京都旅行", "Kyoto trip"],
      ["住宿备选", "Places to stay"],
      ["咖啡馆", "Coffee shops"],
      ["列车时刻表", "Train schedules"],
      ["📚  资料库", "📚  Resources"],
      ["阅读清单", "Reading list"],
      ["《创意行为》", "The Creative Act"],
      ["《观看之道》", "Ways of Seeing"],
      ["设计灵感", "Design inspiration"],
      ["字体与排版", "Typography"],
      ["杂志版式", "Editorial layouts"],
      ["工具与链接", "Tools & links"],
      ["配色方案", "Color palettes"],
      ["图标集", "Icon sets"],
      ["🗄️  归档", "🗄️  Archive"],
      ["往期项目", "Past projects"],
      ["十一月笔记", "November notes"],
      ["🌱  个人", "🌱  Personal"],
      ["日记", "Journal"],
      ["健康", "Health"],
      ["食谱", "Recipes"],
      ["📅  日历", "📅  Calendar"],
      ["本周计划", "Weekly plan"],
      ["近期活动", "Upcoming events"],
    ]);
    function translateDemo(old, sample) {
      if (!old || old.t !== original.get(sample.t)) return;
      old.t = sample.t;
      if (sample.note && old.note === original.get(sample.note))
        old.note = sample.note;
      sample.c.forEach((child, i) => translateDemo(old.c[i], child));
    }
    translateDemo(state.root, root);
  }
  root = state?.root || root;
  return {
    ...state,
    root,
    current: state?.current || root.c[1]?.id || "home",
    expanded: state?.expanded || [root.c[1]?.id],
  };
}
