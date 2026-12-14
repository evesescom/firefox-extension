const MAX_RENDER = 50;
const norm = (s) => String(s).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export function createCombobox(input, listEl, { items = [], onChange, onOpen } = {}) {
  let pool = [];
  let view = [];
  let active = -1;
  let moved = false;
  let open = false;
  let value = "";
  let committed = "";
  let index = [];
  const listId = listEl.id;
  const optId = (i) => listId + "-opt-" + i;
  function setItems(next) {
    items = next || [];
    index = items.map((it) => {
      const label = norm(it.label);
      return { code: norm(it.value), label, words: label.split(/[\s\-/(),.]+/) };
    });
  }
  setItems(items);
  function rank(e, q) {
    if (e.code === q) return 0;
    if (e.code.startsWith(q)) return 1;
    if (e.label.startsWith(q)) return 2;
    for (const w of e.words) if (w && w.startsWith(q)) return 3;
    if (e.label.includes(q)) return 4;
    if (e.code.includes(q)) return 5;
    return -1;
  }
  function filter(raw) {
    const q = norm(raw.trim());
    if (!q) return { rows: items.slice(0, MAX_RENDER), total: items.length };
    const hits = [];
    for (let i = 0; i < index.length; i++) {
      const r = rank(index[i], q);
      if (r >= 0) hits.push({ r, i });
    }
    hits.sort((a, b) => a.r - b.r || a.i - b.i);
    return { rows: hits.slice(0, MAX_RENDER).map((h) => items[h.i]), total: hits.length };
  }
  function render() {
    const { rows, total } = filter(input.value);
    view = rows;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < rows.length; i++) {
      let li = pool[i];
      if (!li) {
        li = document.createElement("li");
        li.className = "cb-opt";
        li.setAttribute("role", "option");
        li.id = optId(i);
        li.append(document.createElement("span"), document.createElement("span"));
        li.lastChild.className = "cb-sub";
        pool[i] = li;
      }
      li.firstChild.textContent = rows[i].label;
      li.lastChild.textContent = rows[i].sub || "";
      li.setAttribute("aria-selected", "false");
      li.dataset.i = String(i);
      frag.append(li);
    }
    if (!rows.length) {
      const p = document.createElement("li");
      p.className = "cb-none";
      p.setAttribute("role", "presentation");
      p.textContent = items.length ? "No matches" : "Nothing available right now";
      frag.append(p);
    } else if (total > rows.length) {
      const p = document.createElement("li");
      p.className = "cb-more";
      p.setAttribute("role", "presentation");
      p.textContent = "+" + (total - rows.length) + " more \u2014 keep typing";
      frag.append(p);
    }
    listEl.replaceChildren(frag);
    active = rows.length ? 0 : -1;
    paint();
  }
  function paint() {
    for (let i = 0; i < view.length; i++) {
      pool[i].setAttribute("aria-selected", String(i === active));
    }
    if (active >= 0) {
      input.setAttribute("aria-activedescendant", optId(active));
      pool[active].scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }
  function move(d) {
    if (!view.length) return;
    moved = true;
    const n = view.length;
    active = ((active + d) % n + n) % n;
    paint();
  }
  function place() {
    const r = input.getBoundingClientRect();
    const scroller = input.closest(".panel");
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (r.bottom < box.top || r.top > box.bottom) return hide();
    }
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 160 && above > below;
    listEl.style.left = Math.round(r.left) + "px";
    listEl.style.width = Math.round(r.width) + "px";
    listEl.style.maxHeight = Math.max(96, Math.min(280, up ? above : below)) + "px";
    if (up) {
      listEl.style.top = "auto";
      listEl.style.bottom = Math.round(window.innerHeight - r.top + 4) + "px";
    } else {
      listEl.style.bottom = "auto";
      listEl.style.top = Math.round(r.bottom + 4) + "px";
    }
  }
  function show() {
    if (open) return;
    open = true;
    listEl.hidden = false;
    input.setAttribute("aria-expanded", "true");
    place();
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    if (onOpen) onOpen();
  }
  function hide() {
    if (!open) return;
    open = false;
    listEl.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    document.removeEventListener("scroll", place, true);
    window.removeEventListener("resize", place);
  }
  function commit(i) {
    moved = false;
    const it = view[i];
    if (!it) return;
    value = it.value;
    committed = it.label;
    input.value = it.label;
    hide();
    if (onChange) onChange(value, it);
  }
  input.addEventListener("input", () => {
    show();
    render();
  });
  input.addEventListener("focus", () => {
    input.select();
    show();
    render();
  });
  input.addEventListener("keydown", (e) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) {
          show();
          render();
        } else move(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!open) {
          show();
          render();
        } else move(-1);
        break;
      case "PageDown":
        if (open) {
          e.preventDefault();
          move(10);
        }
        break;
      case "PageUp":
        if (open) {
          e.preventDefault();
          move(-10);
        }
        break;
      case "Home":
      case "End":
        if (open && view.length) {
          e.preventDefault();
          moved = true;
          active = e.key === "Home" ? 0 : view.length - 1;
          paint();
        }
        break;
      case "Enter":
        if (open && active >= 0) {
          e.preventDefault();
          commit(active);
        }
        break;
      case "Escape":
        e.preventDefault();
        if (open) hide();
        else if (input.value) {
          input.value = "";
          value = "";
          committed = "";
          if (onChange) onChange("", null);
        }
        break;
      case "Tab":
        if (open && active >= 0 && moved) commit(active);
        else hide();
        break;
    }
  });
  listEl.addEventListener("mousedown", (e) => e.preventDefault());
  listEl.addEventListener("click", (e) => {
    const li = e.target.closest(".cb-opt");
    if (li) commit(Number(li.dataset.i));
  });
  listEl.addEventListener("pointermove", (e) => {
    const li = e.target.closest(".cb-opt");
    if (li && Number(li.dataset.i) !== active) {
      active = Number(li.dataset.i);
      paint();
    }
  });
  input.addEventListener("blur", () => {
    hide();
    input.value = committed;
  });
  return {
    get value() {
      return value;
    },
    setItems(next) {
      setItems(next);
      if (open) render();
    },
    clear() {
      value = "";
      committed = "";
      input.value = "";
      moved = false;
      hide();
    },
    disable(on) {
      input.disabled = !!on;
      if (on) hide();
    },
    // Choose an item from code, as if the user had: used to restore the last
    // choice and to pick the service the current site obviously needs.
    // Returns false when the value is not on offer, and changes nothing then.
    select(v) {
      const it = items.find((x) => String(x.value) === String(v));
      if (!it) return false;
      value = it.value;
      committed = it.label;
      input.value = it.label;
      moved = false;
      if (onChange) onChange(value, it);
      return true;
    }
  };
}
