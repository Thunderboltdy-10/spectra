import { PYTHON_FIGURES, PYTHON_FILE_OUT_BYTES, PYTHON_FILES_OUT, PYTHON_SVG_CHARS } from "../../../../../shared/python";
import { WIDGET_HUES, WIDGET_TOKENS } from "../../widgets/widget-document";

const paper = WIDGET_TOKENS.light;
/** The hues in the order a graph takes them, the easiest to tell apart first; yellow is darker, or a line of it is lost on paper. */
const HUES = [WIDGET_HUES.blue, WIDGET_HUES.orange, WIDGET_HUES.green, WIDGET_HUES.red, WIDGET_HUES.violet, "#d4b23c"];
/** What turns with light and dark. The colour itself stays behind the name, for where there is none (a board, a file). */
const TURNS = { "ink-1": "ink-1", "ink-2": "ink-2", "ink-3": "ink-3", "paper-3": "paper-3", "paper-0": "paper-0" } as const;

/*
 * Runs in Python around the person's program: graphs in Spectra's look unless
 * the program styles its own, Excel files read by the reader that is here, and
 * the figures and files it leaves taken out.
 */
export const PYTHON_AROUND = String.raw`
import sys, os, io, re, json, base64, traceback, linecache
PAPER = "${paper["paper-0"]!.toLowerCase()}"
INK = "${paper["ink-1"]!.toLowerCase()}"
TURNS = json.loads('''${JSON.stringify(Object.fromEntries(Object.keys(TURNS).map((name) => [paper[name]!.toLowerCase(), `var(--${name},${paper[name]})`])))}''')
SVG_CHARS = ${PYTHON_SVG_CHARS}

def settle_matplotlib(fonts):
    import matplotlib
    matplotlib.use("agg")
    from matplotlib import font_manager
    import matplotlib.pyplot as plt
    from cycler import cycler
    for path in fonts:
        try: font_manager.fontManager.addfont(path)
        except Exception: pass
    plt.rcdefaults()
    matplotlib.rcParams.update({
        "font.family": ["Figtree", "DejaVu Sans"] if fonts else ["DejaVu Sans"], "font.size": 11, "mathtext.fontset": "cm",
        "axes.prop_cycle": cycler(color=${JSON.stringify(HUES)}),
        "axes.spines.top": False, "axes.spines.right": False, "axes.edgecolor": "${paper["ink-3"]}", "axes.linewidth": 0.9,
        "axes.labelcolor": INK, "axes.labelsize": 11, "axes.titlesize": 13, "axes.titleweight": 600, "axes.titlelocation": "left", "axes.titlepad": 12,
        "axes.grid": True, "axes.axisbelow": True, "grid.color": "${paper["paper-3"]}", "grid.linewidth": 0.8,
        "axes.facecolor": PAPER, "figure.facecolor": PAPER, "savefig.facecolor": PAPER,
        "text.color": INK, "xtick.color": "${paper["ink-3"]}", "ytick.color": "${paper["ink-3"]}", "xtick.labelcolor": "${paper["ink-2"]}", "ytick.labelcolor": "${paper["ink-2"]}",
        "xtick.labelsize": 10, "ytick.labelsize": 10, "legend.frameon": False, "legend.fontsize": 10,
        "lines.linewidth": 2, "lines.solid_capstyle": "butt", "lines.markersize": 6, "errorbar.capsize": 3, "patch.edgecolor": PAPER, "hist.bins": "auto",
        "boxplot.medianprops.color": INK, "figure.figsize": (6.4, 3.9), "figure.dpi": 100, "figure.autolayout": True, "figure.max_open_warning": 0,
        "svg.fonttype": "path", "svg.hashsalt": "spectra", "image.cmap": "viridis",
    })
    plt.show = lambda *a, **k: None
    plt.close("all")

def settle_pandas():
    import pandas as pd
    for option, value in {"display.width": 160, "display.max_columns": 30, "display.max_rows": 80}.items(): pd.set_option(option, value)
    for kind in ("xlsx", "xlsm", "xlsb", "xls", "ods"):
        try: pd.set_option("io.excel." + kind + ".reader", "calamine")
        except Exception: pass

def _png(figure, dpi, colours=0):
    out = io.BytesIO()
    figure.savefig(out, format="png", dpi=dpi, bbox_inches="tight", pad_inches=0.12)
    if colours:
        from PIL import Image
        small = io.BytesIO()
        out.seek(0)
        Image.open(out).convert("RGB").quantize(colors=colours).save(small, format="PNG", optimize=True)
        return small.getvalue()
    return out.getvalue()

def _round(match):
    # A small number is a scale, where every digit counts.
    if abs(float(match.group(0))) < 1: return match.group(0)
    text = "%.2f" % float(match.group(0))
    return text.rstrip("0").rstrip(".") if "." in text else text

def _letter(match):
    # A letter's outline in whole numbers, 800 to its height, each point from the one before: a third as long, and the same to the eye.
    out, x, y, begun = [], 0, 0, (0, 0)
    for command, numbers in re.findall(r"([MLQCZz])([^MLQCZz]*)", match.group(2)):
        if command in "Zz":
            out.append("z")
            x, y = begun
            continue
        try: points = [round(int(number) / 8) for number in numbers.split()]
        except ValueError: return match.group(0)
        out.append(command.lower() + " ".join(str(value - (y if at % 2 else x)) for at, value in enumerate(points)).replace(" -", "-"))
        x, y = points[-2:]
        if command == "M": begun = (x, y)
    return match.group(1) + "".join(out) + match.group(3) + ' transform="scale(0.125)"'

def _short(match):
    # By its typeface, so the same name is the same letter in every graph on a page.
    import zlib
    return match.group(1) + "g%x-" % (zlib.crc32(match.group(2).encode()) & 0xfffff) + match.group(3)

def _marks(svg):
    # A mark (a tick, a point) says its own line; each place it stands repeats only what it doesn't say.
    own = {name: (outline, style) for name, outline, style in re.findall(r'<path id="(m\w+)" d="([^"]*)" style="([^"]*)"', svg)}
    def slim(match):
        outline, style = own.get(match.group(2), ("", ""))
        if "stroke:" not in style: return match.group(0)
        # Two ends have no inside to fill.
        if re.fullmatch(r"M[^MLQCZz]*L[^MLQCZz]*", outline.strip()): return match.group(1) + "/>"
        left = [part for part in match.group(3).split(";") if part.strip() and not part.strip().startswith(("stroke:", "stroke-width:") if "stroke-width:" in style else "stroke:")]
        return match.group(1) + (' style="' + ";".join(left) + '"' if left else "") + "/>"
    return re.sub(r'(<use xlink:href="#(m\w+)"[^>]*?) style="([^"]*)"/>', slim, svg)

def _bare(svg):
    # Groups that say nothing go, and what is drawn by name is kept in one place.
    out, open_groups = [], []
    for tag in re.split(r"(<g(?: [^>]*)?>|</g>)", svg):
        if tag == "</g>":
            if open_groups.pop(): out.append(tag)
        elif re.match(r"<g[ >]", tag):
            open_groups.append(tag != "<g>")
            if tag != "<g>": out.append(tag)
        else: out.append(tag)
    svg = "".join(out)
    named = "".join(re.findall(r"<defs>(.*?)</defs>", svg, flags=re.S))
    svg = re.sub(r"<defs>.*?</defs>", "", svg, flags=re.S)
    return svg.replace(">", "><defs>" + named + "</defs>", 1) if named else svg

def _svg(figure, dpi):
    out = io.StringIO()
    # The drawing lies on the page it is shown on; only the picture (PNG) brings its paper.
    plain = [axes for axes in figure.axes if _hex(axes.get_facecolor()) == PAPER]
    ground = {"facecolor": "none"} if _hex(figure.get_facecolor()) == PAPER else {}
    for axes in plain: axes.set_facecolor("none")
    try:
        figure.savefig(out, format="svg", dpi=dpi, bbox_inches="tight", pad_inches=0.12, metadata={"Date": None, "Creator": None, "Format": None, "Type": None}, **ground)
    finally:
        for axes in plain: axes.set_facecolor(PAPER)
    svg = out.getvalue()
    svg = svg[svg.index("<svg"):].strip()
    svg = re.sub(r"<metadata>.*?</metadata>|<!--.*?-->|<style.*?</style>", "", svg, flags=re.S)
    # Numbers to a hundredth of a point; a picture inside keeps its own.
    svg = re.sub(r"(?<=[\s\"(,MLCQZz])-?\d+\.\d{3,}(?=[\s\",)LCQZz])", _round, svg)
    svg = re.sub(r'(<path id="[^"]+" d=")([^"]+)(") transform="scale\(0\.015625\)"', _letter, svg)
    svg = re.sub(r'(id="|href="#)([A-Za-z][\w-]*?)-([0-9a-f]+)(?=")', _short, svg)
    svg = re.sub(r">\s+<", "><", svg)
    svg = re.sub(r"\s*\n\s*", " ", svg)
    svg = re.sub(r'(<use xlink:href="[^"]+") transform="translate\((-?[\d.]+) 0\)"/>', r'\1 x="\2"/>', svg)
    svg = _marks(svg).replace("xlink:href=", "href=")
    svg = re.sub(r'(id="|href="#|url\(#)([mp][0-9a-f]{6})[0-9a-f]{4}(?=["\)])', r"\1\2", svg)
    # Names nothing points at, groups around one thing, and spaces.
    named = set(re.findall(r"#([\w-]+)", svg))
    svg = re.sub(r' id="([^"]+)"', lambda match: match.group(0) if match.group(1) in named else "", svg)
    svg = _bare(svg)
    while "></g>" in svg and (slimmer := re.sub(r"<g [^>]*></g>", "", svg)) != svg: svg = slimmer
    svg = re.sub(r' d="([^"]+)"', lambda match: ' d="' + re.sub(r" ?([MLQCZHVz]) ?", r"\1", match.group(1)).strip().replace(" -", "-") + '"', svg)
    svg = re.sub(r' style="([^"]*)"', lambda match: ' style="' + match.group(1).replace("; ", ";").replace("stroke-width: ", "stroke-width:").strip() + '"', svg)
    head, rest = svg.split(">", 1)
    box = re.search(r'viewBox="[^"]+"', head).group(0)
    width = re.search(r'viewBox="\S+ \S+ (\S+)', head).group(1)
    head = '<svg xmlns="http://www.w3.org/2000/svg" ' + box + ' style="display:block;width:100%;max-width:' + str(round(float(width) * 1.42)) + 'px;height:auto;margin:0 auto;stroke-linejoin:round;stroke-linecap:butt"'
    if _hex(figure.get_facecolor()) == PAPER:
        for colour, name in TURNS.items(): rest = rest.replace(": " + colour, ":" + name)
        rest = rest.replace(": #000000", ":" + TURNS[INK])
    rest = re.sub(r' style="[^"]*"', lambda match: match.group(0).replace(": ", ":"), rest)
    # A line between two points has no inside.
    rest = re.sub(r'(<path d="M[^MLQCHVz"]*L[^MLQCHVz"]*"[^>]*? style=")fill:none;', r"\1", rest)
    return head + ">" + rest

def _hex(colour):
    from matplotlib.colors import to_hex
    return to_hex(colour)

def _drawing(figure, png_as):
    svg = _svg(figure, 144)
    if len(svg) <= SVG_CHARS: return svg
    # Thousands of points: they become a picture, the axes and words stay sharp.
    for axes in figure.axes:
        for part in (*axes.lines, *axes.collections, *axes.patches[:0], *axes.images): part.set_rasterized(True)
        if len(axes.patches) > 150:
            for part in axes.patches: part.set_rasterized(True)
    for dpi in (170, 120, 80):
        svg = _svg(figure, dpi)
        if len(svg) <= SVG_CHARS: return svg
    for dpi, colours in ((150, 128), (120, 96), (96, 64), (72, 48), (50, 32)):
        data = base64.b64encode(_png(figure, dpi, colours)).decode("ascii")
        if len(data) <= SVG_CHARS - 600:
            wide, high = png_as
            return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" style="display:block;width:100%%;max-width:%dpx;height:auto;margin:0 auto"><image width="%d" height="%d" href="data:image/png;base64,%s"/></svg>' % (wide, high, wide * 0.45, wide, high, data)
    return None

def take_figures(out):
    """Writes figure-1.svg and figure-1.png and so on; says how many there were."""
    if "matplotlib.pyplot" not in sys.modules: return 0, 0
    import matplotlib.pyplot as plt
    numbers = plt.get_fignums()
    drawn = 0
    for number in numbers[:${PYTHON_FIGURES}]:
        figure = plt.figure(number)
        if not figure.axes and not figure.texts: continue
        drawn += 1
        for axes in figure.axes:
            if axes.images: axes.grid(False)
        png = _png(figure, 220)
        with open(f"{out}/figure-{drawn}.png", "wb") as file: file.write(png)
        svg = _drawing(figure, (int.from_bytes(png[16:20], "big"), int.from_bytes(png[20:24], "big")))
        if svg:
            with open(f"{out}/figure-{drawn}.svg", "w", encoding="utf-8") as file: file.write(svg)
    plt.close("all")
    return drawn, max(0, len(numbers) - ${PYTHON_FIGURES})

def run(code, given):
    """The program in a room of its own. Says what its last line came to, or its error."""
    from pyodide.code import eval_code
    linecache.cache["program.py"] = (len(code), None, code.splitlines(True), "program.py")
    names = {"__name__": "__main__", "__builtins__": __builtins__}
    try:
        value = eval_code(code, names, filename="program.py")
        # The last line of a graph is one of its parts, and says nothing.
        one = value[0] if isinstance(value, (list, tuple)) and value else value
        if value is None or type(one).__module__.startswith("matplotlib"): return "{}"
        return json.dumps({"value": repr(value)[:6000]})
    except SystemExit:
        return "{}"
    except BaseException as error:
        whole = traceback.TracebackException.from_exception(error)
        whole.__cause__ = whole.__context__ = None
        # The program's own lines, and the one where it broke.
        steps = [step for step in whole.stack if step.filename == "program.py"]
        if whole.stack and steps and whole.stack[-1] is not steps[-1]: steps.append(whole.stack[-1])
        whole.stack = traceback.StackSummary.from_list(steps)
        said = "".join(whole.format())
        if isinstance(error, ModuleNotFoundError): said += "\nThat package isn't here and can't be installed."
        return json.dumps({"error": said[-6000:]})

def take_files(room, given, had_figures):
    """New files the program wrote, small enough to send: name and bytes are read by the worker."""
    found, left = [], []
    for folder, _, names in os.walk(room):
        for name in sorted(names):
            path = os.path.join(folder, name)
            if os.path.relpath(path, room) in given: continue
            # A graph it saved and left open is here already, sharper.
            if had_figures and re.search(r"\.(png|svg|pdf|jpe?g)$", name, re.I): continue
            size = os.path.getsize(path)
            if not size or size > ${PYTHON_FILE_OUT_BYTES} or len(found) >= ${PYTHON_FILES_OUT}: left.append(name)
            else: found.append(path)
    return found, left
`;
