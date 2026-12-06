function renderNotice(body, notice) {
  const numbered = !notice.items.some(item => item.heading);
  const list = document.createElement(numbered ? "ol" : "dl");
  list.className = numbered ? "release-notice-list" : "club-welcome-updates";
  for (const item of notice.items) {
    const row = document.createElement(numbered ? "li" : "div");
    const text = numbered ? row : document.createElement("dd");
    text.textContent = item.text;
    if (!numbered) {
      const heading = document.createElement("dt");
      heading.textContent = item.heading ?? "";
      row.append(heading,text);
    }
    if (item.image) {
      const link = document.createElement("a"), image = document.createElement("img");
      link.href = image.src = item.image.src;
      link.target = "_blank";
      link.rel = "noopener";
      image.alt = item.image.alt;
      image.width = item.image.width;
      image.height = item.image.height;
      link.append(image);
      text.append(link);
    }
    list.append(row);
  }
  body.setAttribute("aria-label",notice.title);
  body.replaceChildren(list);
  body.scrollTop = 0;
}

export async function openReleaseHistory() {
  const history = document.getElementById("release-history");
  const body = history.querySelector(".release-history-body");
  const choices = history.querySelector(".release-history-choices");
  choices.replaceChildren();
  body.textContent = "正在读取公告…";
  if (!history.open) history.showModal();
  const controller = new AbortController();
  history.addEventListener("close", () => controller.abort(), {once:true});
  try {
    const response = await fetch("/api/versus/release-notices", {cache:"no-store", signal:controller.signal});
    if (!response.ok) throw new Error();
    const {notices} = await response.json();
    if (!notices.length) { body.textContent = "暂无更新公告"; return; }
    for (const notice of notices) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button secondary";
      button.textContent = notice.title;
      button.setAttribute("aria-pressed", String(notice === notices[0]));
      button.onclick = () => {
        for (const choice of choices.children) choice.setAttribute("aria-pressed", String(choice === button));
        renderNotice(body, notice);
      };
      choices.append(button);
    }
    renderNotice(body, notices[0]);
    choices.scrollTop = 0;
  } catch {
    if (!controller.signal.aborted) body.textContent = "公告加载失败，请重新打开。";
  }
}

// Only the foreground tab that won the claim opens the dialog. Persist the receipt
// after showModal succeeds, so an interrupted login can still see the announcement.
export function showLoginReleaseNotice(account, post, isCurrent) {
  const dialog = document.getElementById("release-notice");
  const noticeId = account?.profile?.pendingReleaseNotice;
  if (!dialog || !noticeId) return;
  const tabId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
  const body = {playerId:account.profile.id, accountToken:account.accountToken, noticeId, tabId};
  let shown = false;

  async function check() {
    if (!isCurrent()) return;
    if (!shown && document.hidden) {
      document.addEventListener("visibilitychange", check, {once:true});
      return;
    }
    if (!shown && document.querySelector("dialog[open], #league-dialog-overlay")) {
      setTimeout(check, 1000);
      return;
    }
    try {
      const claim = await post({...body, action:"claim"});
      if (!isCurrent()) return;
      if (claim.currentNoticeId && !shown) {
        body.noticeId = claim.currentNoticeId;
        return void check();
      }
      if (claim.seen) return;
      if (!claim.claimed) {
        setTimeout(check, claim.retryAfterMs);
        return;
      }
      if (!shown) {
        if (document.hidden || document.querySelector("dialog[open], #league-dialog-overlay")) {
          setTimeout(check, 1000);
          return;
        }
        dialog.querySelector("h2").textContent = claim.notice.title;
        renderNotice(dialog.querySelector(".release-history-body"), claim.notice);
        if (!dialog.open) dialog.showModal();
        shown = true;
      }
      const receipt = await post({...body, action:"shown"});
      if (!receipt.seen) setTimeout(check, 1000);
    } catch (error) {
      if (isCurrent() && (!error.status || error.status >= 500)) setTimeout(check, 5000);
    }
  }
  void check();
}
