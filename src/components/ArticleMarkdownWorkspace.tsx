import { EditorView } from "@codemirror/view";
import { Button, createPresenceComponent, DrawerBody, DrawerHeader, DrawerHeaderTitle, InlineDrawer, makeStyles, Menu, MenuButton, MenuItem, MenuList, MenuPopover, MenuTrigger, mergeClasses, motionTokens, OverlayDrawer, Tab, TabList, Tooltip, tokens } from "@fluentui/react-components";
import { DismissRegular, ImageRegular, OptionsRegular } from "@fluentui/react-icons";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { MarkdownEditor } from "./MarkdownEditor";
import type { MarkdownEditRequest, PreviewSyncPosition } from "./MarkdownEditor";
import type { MarkdownEditorMode } from "../editor/markdownModes";
import type { MermaidRenderError } from "./MarkdownPreview";
import { buildApiUrl } from "../lib/apiClient";
import { validateMermaidMarkdown } from "../lib/mermaidValidation";
import type { ResolvedMarkdownResourceUrl } from "../lib/markdownResource";
import type { DraftAsset } from "../shared/assetTypes";
import type { ArticleAuxiliaryTab } from "./ArticleAuxiliaryTabs";

const MarkdownPreview = lazy(() => import("./MarkdownPreview").then((module) => ({ default: module.MarkdownPreview })));
const INLINE_DRAWER_WIDTH = 320;

// Avoid transformed ancestors of native text inputs: iOS Safari can paint selection handles behind them.
const OverlaySurfaceFade = createPresenceComponent({
  enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: motionTokens.durationSlow, easing: motionTokens.curveDecelerateMid, fill: 'none' },
  exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: motionTokens.durationFast, easing: motionTokens.curveAccelerateMid },
});

const useStyles = makeStyles({
  root: {
    position: "relative",
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto auto auto minmax(0, 1fr) auto",
    alignItems: "stretch",
    height: "100%",
    minHeight: 0,
    width: "100%",
    minWidth: 0,
    maxWidth: "100%",
    boxSizing: "border-box",
    overflow: "hidden",
    transition: `grid-template-columns ${tokens.durationGentle} ${tokens.curveEasyEase}`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  commandBar: { gridColumn: "1 / -1", minWidth: 0 },
  contentArea: {
    gridColumn: "1",
    gridRow: "4",
    display: "grid",
    minWidth: 0,
    minHeight: 0,
    maxWidth: "100%",
    overflow: "hidden",
  },
  inlineDrawer: {
    gridColumn: "2",
    gridRow: "4",
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: tokens.colorNeutralBackground1,
  },
  drawerPanelHost: {
    minWidth: 0,
    minHeight: 0,
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
  },
  drawerBody: {
    minWidth: 0,
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    // Fluent gives this scrolling container z-index: 1. Avoid an extra stacking
    // context between the drawer surface and iOS's native text selection views.
    zIndex: 'auto',
  },
  column: {
    minWidth: 0,
    minHeight: 0,
    maxWidth: "100%",
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
  },
  toolbarSlot: {
    gridColumn: "1 / -1",
    gridRow: "3",
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  singleColumnRoot: {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  compactWorkspace: {
    gridTemplateRows: "auto auto auto minmax(0, 1fr) 0",
  },
  modeBar: {
    gridColumn: "1 / -1",
    display: "flex",
    flexWrap: "wrap",
    minWidth: 0,
    alignItems: "center",
    justifyContent: "space-between",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
  },
  modeTabs: {
    maxWidth: "100%",
    overflowX: "auto",
    '@media (max-width: 680px)': { display: "none" },
  },
  modeTabsCompact: { display: 'none' },
  modeMenuButton: {
    display: "none",
    '@media (max-width: 680px)': { display: "inline-flex" },
  },
  modeMenuButtonCompact: { display: 'inline-flex' },
  modeActions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    minWidth: 0,
  },
  auxiliaryButton: { flexShrink: 0, '@media (max-width: 420px)': { paddingInline: tokens.spacingHorizontalS } },
  splitSeparator: {
    width: "10px",
    minHeight: 0,
    cursor: "col-resize",
    touchAction: "none",
    position: "relative",
    outlineStyle: "none",
    ':after': {
      content: '""',
      position: "absolute",
      insetBlock: 0,
      insetInline: "4px",
      backgroundColor: tokens.colorNeutralStroke2,
    },
    ':hover:after': { backgroundColor: tokens.colorBrandStroke1 },
    ':focus-visible:after': { backgroundColor: tokens.colorBrandStroke1 },
  },
  statusBar: {
    gridColumn: "1 / -1",
    gridRow: "5",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    minWidth: 0,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    overflowWrap: "anywhere",
  },
  statusBarCompact: { display: 'none' },
  statusLowPriority: { '@media (max-width: 560px)': { display: "none" } },
  hiddenColumn: {
    display: "none",
  },
  previewLoading: {
    flex: 1,
    height: "100%",
    minHeight: "220px",
    minWidth: 0,
    width: "100%",
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
  },
});

/**
 * Markdown 编辑器 / 预览区滚动同步调参区。
 *
 * 参数分成 7 组：
 * 1. active source：判断当前是谁在主动滚动。
 * 2. editor -> preview 实时跟随：用户滚编辑器时，预览如何跟着动。
 * 3. 补偿动画：非实时滚动的大跨度跳转如何变平滑。
 * 4. editor 到底识别：编辑器到底时，预览必须到底。
 * 5. 光标 reveal：光标移动后，预览是否主动对齐到光标位置。
 * 6. preview -> editor：用户滚预览时，编辑器如何反向跟随。
 * 7. PreviewLineMap 重建：预览 DOM 高度变化后，何时重建映射表。
 */
const SYNC_TUNING = {
  // ---------------------------------------------------------------------------
  // 1. 主动滚动源控制
  // ---------------------------------------------------------------------------

  /**
   * 用户停止滚动后，active source 保持多久。
   *
   * 调大：慢速滚动更稳定，但双向切换稍慢。
   * 调小：双向切换更灵敏，但慢速滚动可能断续。
   *
   * 推荐范围：600 ~ 1000
   */
  scrollSourceReleaseDelay: 800,

  /**
   * 普通程序性 scrollTop 设置的忽略阈值。
   *
   * 这是“普通瞬时设置”的阈值，不是实时跟随阈值。
   * 实时跟随用 liveScrollEpsilon。
   *
   * 推荐范围：1 ~ 3
   */
  programmaticScrollEpsilon: 2,

  // ---------------------------------------------------------------------------
  // 2. editor -> preview 实时跟随
  // ---------------------------------------------------------------------------

  /**
   * 是否启用 editor -> preview 的 rAF 微平滑。
   *
   * 开启后，预览不会每次硬跳到目标位置，而是在 1~3 帧内快速追上。
   */
  liveFollowEnabled: true,

  /**
   * 实时跟随每帧向目标靠近的比例。
   *
   * 越高：越跟手，但越接近硬跳。
   * 越低：越丝滑，但预览可能慢半拍。
   *
   * 推荐：0.62 更柔，0.72 均衡，0.82 更跟手。
   * 推荐范围：0.6 ~ 0.85
   */
  liveFollowSmoothing: 0.72,

  /**
   * 实时跟随距离目标小于多少 px 时直接贴合。
   *
   * 推荐范围：0.5 ~ 2
   */
  liveFollowSnapDistance: 1,

  /**
   * 实时跟随专用忽略阈值。
   *
   * 这个值应该比 programmaticScrollEpsilon 小，否则小幅滚动会有颗粒感。
   *
   * 推荐范围：0.25 ~ 1
   */
  liveScrollEpsilon: 0.5,

  /**
   * editor -> preview 的语义同步权重。
   *
   * semantic target：根据源码行和预览 DOM anchor 对齐。
   * ratio target：根据 editor / preview 全局滚动比例对齐。
   *
   * 越高：越准，但更容易有锚点感。
   * 越低：越顺，但可能略偏。
   *
   * 推荐范围：0.65 ~ 0.85
   */
  editorToPreviewSemanticWeight: 0.75,

  /**
   * editor 顶部源码行取样点。
   *
   * 不直接取视口最顶部，而是向下偏移一点，避免卡在半行边界时抖动。
   *
   * 推荐范围：12 ~ 24
   */
  editorScrollAnchorYOffset: 16,

  // ---------------------------------------------------------------------------
  // 3. 大跨度补偿动画
  // ---------------------------------------------------------------------------

  /**
   * 补偿动画的最小触发距离。
   *
   * 小于这个距离时，直接设置，避免小误差也一直滑动。
   *
   * 推荐范围：16 ~ 40
   */
  correctionMinDistance: 20,

  /**
   * 补偿动画基础时长。
   *
   * 推荐范围：100 ~ 160
   */
  correctionBaseDuration: 130,

  /**
   * 补偿动画最长时长。
   *
   * 大跨度过渡是否明显，主要看这个参数和 correctionDistanceFactor。
   *
   * 推荐范围：260 ~ 460
   */
  correctionMaxDuration: 360,

  /**
   * 距离对补偿动画时长的影响。
   *
   * duration = correctionBaseDuration + distance * correctionDistanceFactor，
   * 然后被 correctionMaxDuration 截断。
   *
   * 推荐范围：0.10 ~ 0.24
   */
  correctionDistanceFactor: 0.18,

  // ---------------------------------------------------------------------------
  // 4. editor 到底识别 + preview 独立贴底控制器
  // ---------------------------------------------------------------------------

  /**
   * editor 距离底部多少 px 内，就认为已经到底。
   *
   * 如果 editor 明明到底但 preview 没到底：调大。
   * 如果 preview 太早被吸到底：调小。
   *
   * 推荐范围：48 ~ 96
   */
  editorBottomStickEpsilon: 72,

  /**
   * editor 滚动比例达到多少，就认为接近底部。
   *
   * 如果某些文章底部仍然识别不到：调低，例如 0.99。
   * 如果 preview 太早到底：调高，例如 0.995。
   *
   * 推荐范围：0.99 ~ 0.998
   */
  editorBottomStickRatio: 0.992,

  /**
   * 判断 editor 底部可见行时，距离视口底部向上偏移多少 px。
   *
   * 推荐范围：12 ~ 24
   */
  editorBottomAnchorYOffset: 16,

  /**
   * editor 到底后，preview 是否使用独立贴底动画。
   *
   * 这是独立 bottom-stick controller，不再复用普通 correction animation。
   */
  bottomStickSmoothEnabled: true,

  /**
   * preview 独立贴底动画时长。
   *
   * 如果贴底动画不明显：调大到 500。
   * 如果贴底太慢：调小到 180 ~ 260。
   *
   * 推荐范围：180 ~ 500
   */
  bottomStickSmoothDuration: 400,

  /**
   * preview 贴底动画距离目标小于多少 px 时直接吸附到底。
   *
   * 推荐范围：0.5 ~ 4
   */
  bottomStickSnapDistance: 1,

  /**
   * preview 距离底部小于这个值时，认为已经贴底。
   *
   * 推荐范围：1 ~ 8
   */
  previewBottomEpsilon: 2,

  // ---------------------------------------------------------------------------
  // 5. 光标 reveal
  // ---------------------------------------------------------------------------

  /**
   * 光标移动后，把目标行放在 preview 视口的哪个高度位置。
   *
   * 0.00：目标行贴近顶部。
   * 0.18：推荐默认，比较克制。
   * 0.50：目标行居中，但跳动跨度会更大。
   *
   * 推荐范围：0.12 ~ 0.30
   */
  cursorRevealRatio: 0.18,

  /**
   * 光标 reveal 的动画时长。
   *
   * 推荐范围：100 ~ 220
   */
  cursorRevealSmoothDuration: 150,

  /**
   * content edit 场景下，目标 scrollTop 和当前 scrollTop 差距小于该值时不滚动。
   *
   * 这是防止“每输入一个字都做 3px / 8px / 15px 微调”的关键。
   */
  contentEditScrollDeadband: 32,

  /**
   * content edit 场景下，目标点距离 Preview 可视区边缘小于该值时才考虑滚动。
   *
   * 普通 cursor reveal 的 visibilityPadding 可以继续是 48；
   * content edit 要更宽松，避免输入时太敏感。
   */
  contentEditVisibilityPadding: 72,

  /**
   * 当正在编辑文档最后几行时，如果 Preview 已经接近底部，则优先保持底部稳定。
   */
  contentEditTailLineThreshold: 3,

  /**
   * Preview 距离底部小于该值时，认为它已经处于末尾输入状态。
   */
  contentEditPreviewBottomStickEpsilon: 96,

  /**
   * content edit 场景下，如果需要贴底，使用更短更稳的贴底时长。
   */
  contentEditBottomStickDuration: 80,

  // ---------------------------------------------------------------------------
  // 6. preview -> editor 反向同步
  // ---------------------------------------------------------------------------

  /**
   * preview -> editor 滚动中只做比例轻量跟随。
   * 停下来后等待这个时间，再用源码行做一次校准。
   *
   * 推荐范围：300 ~ 700
   */
  previewToEditorSettleDelay: 450,

  // ---------------------------------------------------------------------------
  // 7. PreviewLineMap 重建
  // ---------------------------------------------------------------------------

  /**
   * PreviewLineMap 延迟重建时间。
   *
   * 图片加载、Mermaid 渲染、预览尺寸变化后会标记 dirty，
   * 但不应该立刻抢滚动帧重建。
   *
   * 推荐范围：120 ~ 300
   */
  scrollMapRebuildDelay: 180,

  /**
   * 用户 pointer 仍停在 editor / preview 上时，是否推迟 PreviewLineMap 重建。
   *
   * 一般保持 true。
   */
  deferRebuildWhilePointerInside: true,
} as const;

type PreviewLineMap = {
  lines: number[];
  previewYs: number[];
  previewMaxScrollTop: number;
};

type ScrollSource = "editor" | "preview" | null;

type SourceAnchor = {
  line: number;
  previewY: number;
};

type ArticleMarkdownWorkspaceProps = {
  markdown: string;
  onChange: (markdown: string) => void;
  resolveResourceUrl?: (src: string) => ResolvedMarkdownResourceUrl;
  assets?: DraftAsset[];
  onAssetObjectUrlsChange?: (urls: Record<string, string>) => void;
  editRequest?: MarkdownEditRequest;
  onEditConsumed?: (id: string) => void;
  onEditRejected?: (request: MarkdownEditRequest, currentMarkdown: string) => void;
  onPasteImages?: (files: File[], anchorId: string, finishAnchor: (requestIds: string[]) => void) => void;
  onCompositionStateChange?: (composing: boolean) => void;
  onSaveShortcut?: () => void;
  onMermaidRenderErrorsChange?: (errors: MermaidRenderError[]) => void;
  onMermaidValidationErrorsChange?: (errors: MermaidRenderError[]) => void;
  documentKey?: string;
  readOnly?: boolean;
  commandBar?: ReactNode;
  auxiliaryPanel?: ReactNode | ((controls: ArticleAuxiliaryPanelControls) => ReactNode);
};

export type ArticleAuxiliaryPanelControls = {
  selectedTab: ArticleAuxiliaryTab;
  onSelectTab: (tab: ArticleAuxiliaryTab) => void;
  openSourceAtFrontMatter: () => void;
};

function AuxiliaryPanelRenderer({
  panel,
  controls,
}: {
  panel: ReactNode | ((controls: ArticleAuxiliaryPanelControls) => ReactNode) | undefined;
  controls: ArticleAuxiliaryPanelControls;
}) {
  return typeof panel === "function" ? panel(controls) : panel;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

const mapByGlobalRatio = (
  sourceScrollTop: number,
  sourceMax: number,
  targetMax: number,
) => {
  if (sourceMax <= 0) return 0;
  return targetMax * (sourceScrollTop / sourceMax);
};

const getPreviewY = (previewRoot: HTMLElement, element: HTMLElement) => {
  if (element.offsetParent === previewRoot) return element.offsetTop;

  const rootRect = previewRoot.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  return elementRect.top - rootRect.top + previewRoot.scrollTop;
};

const buildPreviewLineMap = (
  view: EditorView,
  previewRoot: HTMLElement,
): PreviewLineMap => {
  const previewMaxScrollTop = Math.max(
    0,
    previewRoot.scrollHeight - previewRoot.clientHeight,
  );
  const anchorByLine = new Map<number, number>([[1, 0]]);
  const addAnchor = (line: number, previewY: number, mode: "min" | "max") => {
    const safeLine = Math.min(
      view.state.doc.lines,
      Math.max(1, Math.floor(line)),
    );
    const safePreviewY = clamp(previewY, 0, previewMaxScrollTop);
    const current = anchorByLine.get(safeLine);
    if (current == null) {
      anchorByLine.set(safeLine, safePreviewY);
      return;
    }

    anchorByLine.set(
      safeLine,
      mode === "min"
        ? Math.min(current, safePreviewY)
        : Math.max(current, safePreviewY),
    );
  };

  const previewAnchors = Array.from(
    previewRoot.querySelectorAll<HTMLElement>("[data-source-line]"),
  )
    .map((element) => ({
      element,
      startLine: Number(element.dataset.sourceLine),
      endLine: Number(element.dataset.sourceEndLine),
    }))
    .filter(
      (anchor) => Number.isFinite(anchor.startLine) && anchor.startLine >= 1,
    )
    .sort((a, b) => a.startLine - b.startLine);

  for (const anchor of previewAnchors) {
    const previewY = getPreviewY(previewRoot, anchor.element);
    if (!Number.isFinite(previewY)) continue;

    const startLine = Math.min(
      view.state.doc.lines,
      Math.max(1, Math.floor(anchor.startLine)),
    );
    const endLine = Number.isFinite(anchor.endLine)
      ? Math.min(
          view.state.doc.lines,
          Math.max(startLine, Math.floor(anchor.endLine)),
        )
      : startLine;

    addAnchor(startLine, previewY, "min");

    if (endLine > startLine) {
      const rectHeight = anchor.element.getBoundingClientRect().height;
      const elementHeight =
        Number.isFinite(rectHeight) && rectHeight > 0
          ? rectHeight
          : anchor.element.offsetHeight;
      addAnchor(endLine, previewY + elementHeight, "max");
    }
  }

  const anchors = Array.from(anchorByLine.entries()).map(
    ([line, previewY]) => ({ line, previewY }),
  );
  anchors.sort((a, b) => a.line - b.line);

  const normalized: SourceAnchor[] = [];
  for (const anchor of anchors) {
    const previous = normalized[normalized.length - 1];
    if (previous && anchor.previewY < previous.previewY) continue;
    normalized.push(anchor);
  }

  const bottomAnchor: SourceAnchor = {
    line: view.state.doc.lines,
    previewY: previewMaxScrollTop,
  };

  const last = normalized[normalized.length - 1];
  if (!last) normalized.push(bottomAnchor);
  else if (last.line === bottomAnchor.line)
    normalized[normalized.length - 1] = bottomAnchor;
  else normalized.push(bottomAnchor);

  return {
    lines: normalized.map((anchor) => anchor.line),
    previewYs: normalized.map((anchor) => anchor.previewY),
    previewMaxScrollTop,
  };
};

const mapSourceLineToPreviewY = (line: number, lineMap: PreviewLineMap) => {
  const { lines, previewYs } = lineMap;
  if (lines.length === 0 || lines.length !== previewYs.length) return undefined;
  if (line <= lines[0]) return previewYs[0];
  if (line >= lines[lines.length - 1]) return previewYs[previewYs.length - 1];

  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (lines[mid] > line) high = mid;
    else low = mid + 1;
  }

  const index = low;
  const lineStart = lines[index - 1];
  const lineEnd = lines[index];
  const yStart = previewYs[index - 1];
  const yEnd = previewYs[index];
  if (lineEnd === lineStart) return yStart;

  const progress = (line - lineStart) / (lineEnd - lineStart);
  return yStart + progress * (yEnd - yStart);
};

const getPreviewRangeForSourceLine = (
  previewRoot: HTMLElement,
  line: number,
) => {
  const candidates = Array.from(
    previewRoot.querySelectorAll<HTMLElement>("[data-source-line]"),
  )
    .map((element) => {
      const startLine = Number(element.dataset.sourceLine);
      const endLine = Number(element.dataset.sourceEndLine);
      if (!Number.isFinite(startLine)) return undefined;

      const safeEndLine = Number.isFinite(endLine)
        ? Math.max(startLine, endLine)
        : startLine;

      return {
        element,
        startLine,
        endLine: safeEndLine,
      };
    })
    .filter(Boolean) as Array<{
    element: HTMLElement;
    startLine: number;
    endLine: number;
  }>;

  const containing = candidates
    .filter(
      (candidate) =>
        candidate.startLine <= line && candidate.endLine >= line,
    )
    .sort((a, b) => {
      const aSpan = a.endLine - a.startLine;
      const bSpan = b.endLine - b.startLine;
      return aSpan - bSpan || b.startLine - a.startLine;
    })[0];

  if (containing) {
    const top = getPreviewY(previewRoot, containing.element);
    const height =
      containing.element.getBoundingClientRect().height ||
      containing.element.offsetHeight ||
      0;

    return {
      top,
      bottom: top + height,
      y: line >= containing.endLine ? top + height : top,
    };
  }

  const previous = candidates
    .filter((candidate) => candidate.endLine < line)
    .sort((a, b) => b.endLine - a.endLine)[0];

  const next = candidates
    .filter((candidate) => candidate.startLine > line)
    .sort((a, b) => a.startLine - b.startLine)[0];

  if (next) {
    const top = getPreviewY(previewRoot, next.element);
    return { top, bottom: top, y: top };
  }

  if (previous) {
    const top = getPreviewY(previewRoot, previous.element);
    const height =
      previous.element.getBoundingClientRect().height ||
      previous.element.offsetHeight ||
      0;

    return { top, bottom: top + height, y: top + height };
  }

  return undefined;
};

const mapPreviewYToSourceLine = (previewY: number, lineMap: PreviewLineMap) => {
  const { lines, previewYs } = lineMap;
  if (lines.length === 0 || lines.length !== previewYs.length) return undefined;
  if (previewY <= previewYs[0]) return lines[0];
  if (previewY >= previewYs[previewYs.length - 1])
    return lines[lines.length - 1];

  let low = 0;
  let high = previewYs.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (previewYs[mid] > previewY) high = mid;
    else low = mid + 1;
  }

  const index = low;
  const yStart = previewYs[index - 1];
  const yEnd = previewYs[index];
  const lineStart = lines[index - 1];
  const lineEnd = lines[index];

  if (yEnd === yStart) return lineStart;

  const progress = (previewY - yStart) / (yEnd - yStart);
  return Math.round(lineStart + progress * (lineEnd - lineStart));
};

const getEditorTopVisibleLine = (view: EditorView) => {
  const rect = view.scrollDOM.getBoundingClientRect();
  const anchorYInViewport = SYNC_TUNING.editorScrollAnchorYOffset;
  const pos = view.posAtCoords({
    x: rect.left + SYNC_TUNING.editorScrollAnchorYOffset,
    y: rect.top + anchorYInViewport,
  });

  if (pos == null) {
    return view.state.doc.lineAt(view.state.selection.main.head).number;
  }

  const line = view.state.doc.lineAt(pos);
  const block = view.lineBlockAt(pos);
  const anchorYInDocument = view.scrollDOM.scrollTop + anchorYInViewport;

  const progress =
    block.height > 0
      ? clamp((anchorYInDocument - block.top) / block.height, 0, 0.999)
      : 0;

  return line.number + progress;
};

const getEditorBottomVisibleLine = (view: EditorView) => {
  const rect = view.scrollDOM.getBoundingClientRect();
  const pos = view.posAtCoords({
    x: rect.left + SYNC_TUNING.editorScrollAnchorYOffset,
    y: rect.bottom - SYNC_TUNING.editorBottomAnchorYOffset,
  });

  if (pos == null) {
    return view.state.doc.lineAt(view.state.selection.main.head).number;
  }

  return view.state.doc.lineAt(pos).number;
};

const isEditorAtBottom = (view: EditorView) => {
  const scrollDom = view.scrollDOM;
  const editorMaxScrollTop = Math.max(
    0,
    scrollDom.scrollHeight - scrollDom.clientHeight,
  );
  if (editorMaxScrollTop <= 0) return true;

  const distanceToBottom = editorMaxScrollTop - scrollDom.scrollTop;
  if (distanceToBottom <= SYNC_TUNING.editorBottomStickEpsilon) return true;

  const ratio = scrollDom.scrollTop / editorMaxScrollTop;
  if (ratio >= SYNC_TUNING.editorBottomStickRatio) return true;

  const bottomVisibleLine = getEditorBottomVisibleLine(view);
  return bottomVisibleLine >= view.state.doc.lines;
};

const isSourceLineNearDocumentEnd = (view: EditorView, line: number) =>
  view.state.doc.lines - line <= SYNC_TUNING.contentEditTailLineThreshold;

const isPreviewNearBottom = (root: HTMLElement) => {
  const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
  return (
    maxScrollTop - root.scrollTop <=
    SYNC_TUNING.contentEditPreviewBottomStickEpsilon
  );
};

const scrollEditorToLine = (view: EditorView, lineNumber: number) => {
  const safeLine = Math.max(
    1,
    Math.min(view.state.doc.lines, Math.round(lineNumber)),
  );
  const line = view.state.doc.line(safeLine);

  view.dispatch({
    effects: EditorView.scrollIntoView(line.from, {
      y: "start",
      yMargin: SYNC_TUNING.editorScrollAnchorYOffset,
    }),
  });
};

export function ArticleMarkdownWorkspace({
  markdown,
  onChange,
  resolveResourceUrl,
  assets = [],
  onAssetObjectUrlsChange,
  editRequest,
  onEditConsumed,
  onEditRejected,
  onPasteImages,
  onCompositionStateChange,
  onSaveShortcut,
  onMermaidRenderErrorsChange,
  onMermaidValidationErrorsChange,
  documentKey,
  readOnly = false,
  commandBar,
  auxiliaryPanel,
}: ArticleMarkdownWorkspaceProps) {
  const styles = useStyles();
  const { t } = useTranslation();
  const [preferredMode, setPreferredMode] = useState<MarkdownEditorMode>("live");
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [splitRatio, setSplitRatio] = useState(50);
  const [auxiliaryPanelOpen, setAuxiliaryPanelOpen] = useState(false);
  const [auxiliaryPanelTab, setAuxiliaryPanelTab] = useState<ArticleAuxiliaryTab>("assets");
  const [inlineDrawerHost, setInlineDrawerHost] = useState<HTMLDivElement | null>(null);
  const [overlayDrawerHost, setOverlayDrawerHost] = useState<HTMLDivElement | null>(null);
  const [auxiliaryPortalTarget] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : (() => {
      const target = document.createElement("div")
      Object.assign(target.style, { minWidth: "0", width: "100%", maxWidth: "100%", boxSizing: "border-box" })
      return target
    })(),
  );
  const [formattingToolbarHost, setFormattingToolbarHost] = useState<HTMLDivElement | null>(null);
  const useInlineDrawer = workspaceWidth >= 1240;
  const inlineDrawerOpen = Boolean(auxiliaryPanelOpen && useInlineDrawer);
  const splitUnavailable = workspaceWidth - (inlineDrawerOpen ? INLINE_DRAWER_WIDTH : 0) <= 960;
  const effectiveMode: MarkdownEditorMode =
    preferredMode === "split" && splitUnavailable ? "live" : preferredMode;
  const isSplitMode = effectiveMode === "split";
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [previewRoot, setPreviewRoot] = useState<HTMLDivElement | null>(null);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);
  const contentAreaRef = useRef<HTMLDivElement | null>(null);
  const splitRatioRef = useRef(50);
  const splitResizingRef = useRef(false);
  const lineCount = markdown.split(/\r\n|\r|\n/).length;
  const [cursorPosition, setCursorPosition] = useState({ line: 1, column: 1 });

  const onAssetObjectUrlsChangeRef = useRef(onAssetObjectUrlsChange);
  const onMermaidRenderErrorsChangeRef = useRef(onMermaidRenderErrorsChange);
  const onMermaidValidationErrorsChangeRef = useRef(onMermaidValidationErrorsChange);
  const mermaidValidationRunRef = useRef(0);
  const editorViewRef = useRef<EditorView | null>(null);
  const previewRootRef = useRef<HTMLDivElement | null>(null);

  const openSourceAtFrontMatter = useCallback(() => {
    setAuxiliaryPanelOpen(false);
    setPreferredMode("source");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const view = editorViewRef.current;
      if (!view) return;
      view.dispatch({
        selection: { anchor: markdown.startsWith("\uFEFF") ? 1 : 0 },
        effects: EditorView.scrollIntoView(markdown.startsWith("\uFEFF") ? 1 : 0, { y: "start" }),
      });
      view.focus();
    }));
  }, [markdown]);

  const auxiliaryPanelControls: ArticleAuxiliaryPanelControls = {
    selectedTab: auxiliaryPanelTab,
    onSelectTab: setAuxiliaryPanelTab,
    openSourceAtFrontMatter,
  };
  const auxiliaryPanelContent = <AuxiliaryPanelRenderer panel={auxiliaryPanel} controls={auxiliaryPanelControls} />;

  useLayoutEffect(() => {
    if (!auxiliaryPortalTarget) return;
    const target = useInlineDrawer ? inlineDrawerHost : overlayDrawerHost;
    if (!target) return;
    target.appendChild(auxiliaryPortalTarget);
    return () => {
      if (auxiliaryPortalTarget.parentElement === target) auxiliaryPortalTarget.remove();
    };
  }, [auxiliaryPortalTarget, inlineDrawerHost, overlayDrawerHost, useInlineDrawer]);

  const scrollMapRef = useRef<PreviewLineMap | undefined>(undefined);
  const scrollMapDirtyRef = useRef(true);
  const scrollMapRebuildTimerRef = useRef<number | undefined>(undefined);

  const activeScrollSourceRef = useRef<ScrollSource>(null);
  const pointerAreaRef = useRef<ScrollSource>(null);

  const suppressEditorScrollRef = useRef(false);
  const suppressPreviewScrollRef = useRef(false);
  const editorSuppressTokenRef = useRef(0);
  const previewSuppressTokenRef = useRef(0);

  const scrollSourceReleaseTimerRef = useRef<number | undefined>(undefined);
  const editorToPreviewFrameRef = useRef<number | undefined>(undefined);
  const previewToEditorFrameRef = useRef<number | undefined>(undefined);
  const previewSettleTimerRef = useRef<number | undefined>(undefined);
  const cursorSyncFrameRef = useRef<number | undefined>(undefined);

  const previewLiveFollowFrameRef = useRef<number | undefined>(undefined);
  const previewLiveFollowTargetRef = useRef<number | undefined>(undefined);
  const previewCorrectionFrameRef = useRef<number | undefined>(undefined);
  const previewCorrectionAnimationRef = useRef<
    | {
        start: number;
        from: number;
        to: number;
        duration: number;
      }
    | undefined
  >(undefined);
  const previewBottomStickFrameRef = useRef<number | undefined>(undefined);
  const previewBottomStickAnimationRef = useRef<
    | {
        start: number;
        from: number;
        duration: number;
      }
    | undefined
  >(undefined);
  const previewBottomStickTargetRef = useRef<number | undefined>(undefined);
  const previewBottomStickActiveRef = useRef(false);

  const latestCursorLineRef = useRef(1);
  const pendingCursorLineRef = useRef<number | undefined>(undefined);
  const pendingEditorContentLineRef = useRef<number | undefined>(undefined);
  const editorContentSyncFrameRef = useRef<number | undefined>(undefined);
  const editorContentSyncTimerRef = useRef<number | undefined>(undefined);
  const previewSuppressReleaseFrameRef = useRef<number | undefined>(undefined);
  const editorSuppressReleaseFrameRef = useRef<number | undefined>(undefined);
  const activeSourceReleaseFrameRef = useRef<number | undefined>(undefined);
  const previewContentChangeFrameRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const root = workspaceRootRef.current;
    if (!root) return undefined;
    const measure = () => setWorkspaceWidth(root.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const updateSplitFromPointer = (clientX: number) => {
    const contentArea = contentAreaRef.current;
    if (!contentArea) return;
    const bounds = contentArea.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const nextRatio = clamp(((clientX - bounds.left) / bounds.width) * 100, 25, 75);
    splitRatioRef.current = nextRatio;
    contentArea.style.gridTemplateColumns = `minmax(0, ${nextRatio}fr) 10px minmax(0, ${100 - nextRatio}fr)`;
  };

  const finishSplitResize = () => {
    if (!splitResizingRef.current) return;
    splitResizingRef.current = false;
    setSplitRatio(splitRatioRef.current);
  };

  const releasePreviewSuppressLater = useCallback((token: number) => {
    if (previewSuppressReleaseFrameRef.current !== undefined) {
      window.cancelAnimationFrame(previewSuppressReleaseFrameRef.current);
    }
    previewSuppressReleaseFrameRef.current = window.requestAnimationFrame(() => {
      previewSuppressReleaseFrameRef.current = window.requestAnimationFrame(() => {
        previewSuppressReleaseFrameRef.current = undefined;
        if (previewSuppressTokenRef.current === token) {
          suppressPreviewScrollRef.current = false;
        }
      });
    });
  }, []);

  const releaseEditorSuppressLater = useCallback((token: number) => {
    if (editorSuppressReleaseFrameRef.current !== undefined) {
      window.cancelAnimationFrame(editorSuppressReleaseFrameRef.current);
    }
    editorSuppressReleaseFrameRef.current = window.requestAnimationFrame(() => {
      editorSuppressReleaseFrameRef.current = window.requestAnimationFrame(() => {
        editorSuppressReleaseFrameRef.current = undefined;
        if (editorSuppressTokenRef.current === token) {
          suppressEditorScrollRef.current = false;
        }
      });
    });
  }, []);

  const cancelPreviewLiveFollowAnimation = useCallback(() => {
    if (previewLiveFollowFrameRef.current !== undefined) {
      window.cancelAnimationFrame(previewLiveFollowFrameRef.current);
      previewLiveFollowFrameRef.current = undefined;
    }
    previewLiveFollowTargetRef.current = undefined;
  }, []);

  const cancelPreviewCorrectionAnimation = useCallback(() => {
    if (previewCorrectionFrameRef.current !== undefined) {
      window.cancelAnimationFrame(previewCorrectionFrameRef.current);
      previewCorrectionFrameRef.current = undefined;
    }
    previewCorrectionAnimationRef.current = undefined;
  }, []);

  const cancelPreviewBottomStickAnimation = useCallback(
    (snapToBottom = false) => {
      if (previewBottomStickFrameRef.current !== undefined) {
        window.cancelAnimationFrame(previewBottomStickFrameRef.current);
        previewBottomStickFrameRef.current = undefined;
      }

      previewBottomStickAnimationRef.current = undefined;
      previewBottomStickTargetRef.current = undefined;
      previewBottomStickActiveRef.current = false;

      if (!snapToBottom) return;

      const root = previewRootRef.current;
      if (!root) return;

      const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
      const token = previewSuppressTokenRef.current + 1;
      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      root.scrollTop = maxScrollTop;
      releasePreviewSuppressLater(token);
    },
    [releasePreviewSuppressLater],
  );

  const cancelPreviewScrollAnimation = useCallback(() => {
    cancelPreviewLiveFollowAnimation();
    cancelPreviewCorrectionAnimation();
    cancelPreviewBottomStickAnimation(false);
  }, [
    cancelPreviewBottomStickAnimation,
    cancelPreviewCorrectionAnimation,
    cancelPreviewLiveFollowAnimation,
  ]);

  const getCorrectionDuration = useCallback(
    (distance: number, preferredDuration?: number) => {
      if (preferredDuration !== undefined) return preferredDuration;

      return clamp(
        SYNC_TUNING.correctionBaseDuration +
          distance * SYNC_TUNING.correctionDistanceFactor,
        SYNC_TUNING.correctionBaseDuration,
        SYNC_TUNING.correctionMaxDuration,
      );
    },
    [],
  );

  const setPreviewScrollTopProgrammatically = useCallback(
    (target: number) => {
      const root = previewRootRef.current;
      if (!root) return;

      const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
      const next = clamp(target, 0, maxScrollTop);
      if (
        Math.abs(root.scrollTop - next) < SYNC_TUNING.programmaticScrollEpsilon
      )
        return;

      const token = previewSuppressTokenRef.current + 1;
      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      root.scrollTop = next;
      releasePreviewSuppressLater(token);
    },
    [releasePreviewSuppressLater],
  );

  const setPreviewScrollTopForContentEdit = useCallback(
    (target: number) => {
      const root = previewRootRef.current;
      if (!root) return;

      const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
      const safeTarget = clamp(target, 0, maxScrollTop);
      const distance = Math.abs(root.scrollTop - safeTarget);

      if (distance < SYNC_TUNING.contentEditScrollDeadband) return;

      const token = previewSuppressTokenRef.current + 1;
      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      root.scrollTop = safeTarget;
      releasePreviewSuppressLater(token);
    },
    [releasePreviewSuppressLater],
  );

  const setPreviewScrollTopLive = useCallback(
    (target: number) => {
      const root = previewRootRef.current;
      if (!root) return;

      cancelPreviewBottomStickAnimation(false);

      const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
      const nextTarget = clamp(target, 0, maxScrollTop);

      if (!SYNC_TUNING.liveFollowEnabled) {
        setPreviewScrollTopProgrammatically(nextTarget);
        return;
      }

      if (Math.abs(root.scrollTop - nextTarget) < SYNC_TUNING.liveScrollEpsilon)
        return;

      previewLiveFollowTargetRef.current = nextTarget;
      if (previewLiveFollowFrameRef.current !== undefined) return;

      const run = () => {
        const currentRoot = previewRootRef.current;
        const target = previewLiveFollowTargetRef.current;

        if (!currentRoot || target === undefined) {
          previewLiveFollowFrameRef.current = undefined;
          return;
        }

        const maxScrollTop = Math.max(
          0,
          currentRoot.scrollHeight - currentRoot.clientHeight,
        );
        const safeTarget = clamp(target, 0, maxScrollTop);
        const distance = safeTarget - currentRoot.scrollTop;

        const token = previewSuppressTokenRef.current + 1;
        previewSuppressTokenRef.current = token;
        suppressPreviewScrollRef.current = true;

        if (Math.abs(distance) <= SYNC_TUNING.liveFollowSnapDistance) {
          currentRoot.scrollTop = safeTarget;
          previewLiveFollowTargetRef.current = undefined;
          previewLiveFollowFrameRef.current = undefined;
          releasePreviewSuppressLater(token);
          return;
        }

        currentRoot.scrollTop += distance * SYNC_TUNING.liveFollowSmoothing;
        releasePreviewSuppressLater(token);
        previewLiveFollowFrameRef.current = window.requestAnimationFrame(run);
      };

      previewLiveFollowFrameRef.current = window.requestAnimationFrame(run);
    },
    [
      cancelPreviewBottomStickAnimation,
      releasePreviewSuppressLater,
      setPreviewScrollTopProgrammatically,
    ],
  );

  const setPreviewScrollTopWithCorrection = useCallback(
    (target: number, preferredDuration?: number) => {
      const root = previewRootRef.current;
      if (!root) return;

      cancelPreviewBottomStickAnimation(false);
      cancelPreviewLiveFollowAnimation();

      const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);
      const safeTarget = clamp(target, 0, maxScrollTop);
      const distance = Math.abs(safeTarget - root.scrollTop);

      if (distance < SYNC_TUNING.correctionMinDistance) {
        setPreviewScrollTopProgrammatically(safeTarget);
        return;
      }

      cancelPreviewCorrectionAnimation();

      const start = performance.now();
      const duration = getCorrectionDuration(distance, preferredDuration);

      previewCorrectionAnimationRef.current = {
        start,
        from: root.scrollTop,
        to: safeTarget,
        duration,
      };

      const run = (now: number) => {
        const currentRoot = previewRootRef.current;
        const animation = previewCorrectionAnimationRef.current;

        if (!currentRoot || !animation) {
          previewCorrectionFrameRef.current = undefined;
          return;
        }

        const progress = clamp(
          (now - animation.start) / animation.duration,
          0,
          1,
        );
        const eased = easeOutCubic(progress);
        const next = animation.from + (animation.to - animation.from) * eased;
        const token = previewSuppressTokenRef.current + 1;

        previewSuppressTokenRef.current = token;
        suppressPreviewScrollRef.current = true;
        currentRoot.scrollTop = next;

        if (progress >= 1) {
          currentRoot.scrollTop = animation.to;
          previewCorrectionAnimationRef.current = undefined;
          previewCorrectionFrameRef.current = undefined;
          releasePreviewSuppressLater(token);
          return;
        }

        releasePreviewSuppressLater(token);
        previewCorrectionFrameRef.current = window.requestAnimationFrame(run);
      };

      previewCorrectionFrameRef.current = window.requestAnimationFrame(run);
    },
    [
      cancelPreviewBottomStickAnimation,
      cancelPreviewCorrectionAnimation,
      cancelPreviewLiveFollowAnimation,
      getCorrectionDuration,
      releasePreviewSuppressLater,
      setPreviewScrollTopProgrammatically,
    ],
  );

  const startPreviewBottomStick = useCallback(() => {
    const root = previewRootRef.current;
    if (!root) return;

    const target = Math.max(0, root.scrollHeight - root.clientHeight);
    previewBottomStickTargetRef.current = target;
    previewBottomStickActiveRef.current = true;

    cancelPreviewLiveFollowAnimation();
    cancelPreviewCorrectionAnimation();

    if (!SYNC_TUNING.bottomStickSmoothEnabled) {
      const token = previewSuppressTokenRef.current + 1;
      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      root.scrollTop = target;
      releasePreviewSuppressLater(token);
      cancelPreviewBottomStickAnimation(false);
      return;
    }

    const distance = Math.abs(target - root.scrollTop);
    if (distance <= SYNC_TUNING.bottomStickSnapDistance) {
      const token = previewSuppressTokenRef.current + 1;
      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      root.scrollTop = target;
      releasePreviewSuppressLater(token);
      cancelPreviewBottomStickAnimation(false);
      return;
    }

    // 如果贴底动画已经在跑，只更新目标，不重启动画。
    if (previewBottomStickFrameRef.current !== undefined) return;

    previewBottomStickAnimationRef.current = {
      start: performance.now(),
      from: root.scrollTop,
      duration: SYNC_TUNING.bottomStickSmoothDuration,
    };

    const run = (now: number) => {
      const currentRoot = previewRootRef.current;
      const animation = previewBottomStickAnimationRef.current;

      if (!currentRoot || !animation || !previewBottomStickActiveRef.current) {
        previewBottomStickFrameRef.current = undefined;
        return;
      }

      const latestTarget = Math.max(
        0,
        currentRoot.scrollHeight - currentRoot.clientHeight,
      );
      previewBottomStickTargetRef.current = latestTarget;

      const progress = clamp(
        (now - animation.start) / animation.duration,
        0,
        1,
      );
      const eased = easeOutCubic(progress);
      const next = animation.from + (latestTarget - animation.from) * eased;
      const token = previewSuppressTokenRef.current + 1;

      previewSuppressTokenRef.current = token;
      suppressPreviewScrollRef.current = true;
      currentRoot.scrollTop = next;

      const remaining = Math.abs(latestTarget - currentRoot.scrollTop);
      if (progress >= 1 || remaining <= SYNC_TUNING.bottomStickSnapDistance) {
        currentRoot.scrollTop = latestTarget;
        previewBottomStickFrameRef.current = undefined;
        previewBottomStickAnimationRef.current = undefined;
        previewBottomStickTargetRef.current = undefined;
        previewBottomStickActiveRef.current = false;
        releasePreviewSuppressLater(token);
        return;
      }

      releasePreviewSuppressLater(token);
      previewBottomStickFrameRef.current = window.requestAnimationFrame(run);
    };

    previewBottomStickFrameRef.current = window.requestAnimationFrame(run);
  }, [
    cancelPreviewBottomStickAnimation,
    cancelPreviewCorrectionAnimation,
    cancelPreviewLiveFollowAnimation,
    releasePreviewSuppressLater,
  ]);

  const setEditorScrollTopProgrammatically = useCallback(
    (target: number) => {
      const view = editorViewRef.current;
      if (!view) return;

      const scrollDom = view.scrollDOM;
      const maxScrollTop = Math.max(
        0,
        scrollDom.scrollHeight - scrollDom.clientHeight,
      );
      const next = clamp(target, 0, maxScrollTop);
      if (
        Math.abs(scrollDom.scrollTop - next) <
        SYNC_TUNING.programmaticScrollEpsilon
      )
        return;

      const token = editorSuppressTokenRef.current + 1;
      editorSuppressTokenRef.current = token;
      suppressEditorScrollRef.current = true;
      scrollDom.scrollTop = next;
      releaseEditorSuppressLater(token);
    },
    [releaseEditorSuppressLater],
  );

  const setEditorScrollToLineProgrammatically = useCallback(
    (lineNumber: number) => {
      const view = editorViewRef.current;
      if (!view) return;

      const token = editorSuppressTokenRef.current + 1;
      editorSuppressTokenRef.current = token;
      suppressEditorScrollRef.current = true;
      scrollEditorToLine(view, lineNumber);
      releaseEditorSuppressLater(token);
    },
    [releaseEditorSuppressLater],
  );

  const rebuildScrollMap = useCallback(() => {
    const view = editorViewRef.current;
    const root = previewRootRef.current;
    if (!view || !root) return undefined;

    const nextMap = buildPreviewLineMap(view, root);
    scrollMapRef.current = nextMap;
    scrollMapDirtyRef.current = false;
    return nextMap;
  }, []);

  const canRebuildScrollMapNow = useCallback(() => {
    if (activeScrollSourceRef.current !== null) return false;
    if (
      SYNC_TUNING.deferRebuildWhilePointerInside &&
      pointerAreaRef.current !== null
    )
      return false;
    return true;
  }, []);

  const scheduleScrollMapRebuild = useCallback(() => {
    if (!isSplitMode) return;
    if (scrollMapRebuildTimerRef.current !== undefined) return;

    scrollMapRebuildTimerRef.current = window.setTimeout(() => {
      scrollMapRebuildTimerRef.current = undefined;
      if (!scrollMapDirtyRef.current) return;
      if (!canRebuildScrollMapNow()) return;
      rebuildScrollMap();
    }, SYNC_TUNING.scrollMapRebuildDelay);
  }, [canRebuildScrollMapNow, isSplitMode, rebuildScrollMap]);

  const invalidateScrollMap = useCallback(() => {
    scrollMapDirtyRef.current = true;
    if (isSplitMode && canRebuildScrollMapNow()) scheduleScrollMapRebuild();
  }, [canRebuildScrollMapNow, isSplitMode, scheduleScrollMapRebuild]);

  const getOrBuildScrollMap = useCallback(() => {
    if (!isSplitMode) return undefined;
    if (!scrollMapDirtyRef.current && scrollMapRef.current)
      return scrollMapRef.current;
    if (scrollMapRef.current && !canRebuildScrollMapNow())
      return scrollMapRef.current;
    return rebuildScrollMap();
  }, [canRebuildScrollMapNow, isSplitMode, rebuildScrollMap]);

  const syncPreviewToCursorLine = useCallback(
    (
      line: number,
      options: {
        forceMap?: boolean;
        fromContentEdit?: boolean;
      } = {},
    ) => {
      if (!isSplitMode) return;
      // 只有用户正在滚 preview 时，才延迟 editor cursor reveal。
      // 如果 active source 是 editor，说明 editor 本来就是同步源，应该允许 preview 跟随。
      if (activeScrollSourceRef.current === "preview") {
        pendingCursorLineRef.current = line;
        return;
      }

      const root = previewRootRef.current;
      const lineMap = options.forceMap
        ? rebuildScrollMap()
        : getOrBuildScrollMap();
      if (!root || !lineMap) {
        pendingCursorLineRef.current = line;
        return;
      }

      const range = getPreviewRangeForSourceLine(root, line);
      const previewY = range?.y ?? mapSourceLineToPreviewY(line, lineMap);
      if (previewY == null) return;

      const visibilityPadding = options.fromContentEdit
        ? SYNC_TUNING.contentEditVisibilityPadding
        : 48;
      const visibleTop = root.scrollTop + visibilityPadding;
      const visibleBottom =
        root.scrollTop + root.clientHeight - visibilityPadding;
      const pointVisible = previewY >= visibleTop && previewY <= visibleBottom;

      if (options.fromContentEdit && pointVisible) {
        pendingCursorLineRef.current = undefined;
        return;
      }

      // 如果目标行已经在 preview 可视区内，不要为了固定 reveal 比例而强行滚动。
      if (range) {
        const rangeHeight = range.bottom - range.top;
        const visibleHeight = visibleBottom - visibleTop;
        const rangeIntersectsViewport =
          range.bottom >= visibleTop && range.top <= visibleBottom;

        if (
          !options.fromContentEdit &&
          (pointVisible ||
            (rangeHeight <= visibleHeight && rangeIntersectsViewport))
        ) {
          pendingCursorLineRef.current = undefined;
          return;
        }
      } else if (!options.fromContentEdit && pointVisible) {
        pendingCursorLineRef.current = undefined;
        return;
      }

      const target =
        previewY - root.clientHeight * SYNC_TUNING.cursorRevealRatio;
      const safeTarget = clamp(target, 0, lineMap.previewMaxScrollTop);

      if (options.fromContentEdit) {
        const view = editorViewRef.current;
        const maxScrollTop = Math.max(0, root.scrollHeight - root.clientHeight);

        if (pointVisible) {
          pendingCursorLineRef.current = undefined;
          return;
        }

        if (
          view &&
          isSourceLineNearDocumentEnd(view, line) &&
          isPreviewNearBottom(root)
        ) {
          pendingCursorLineRef.current = undefined;
          const bottomDistance = Math.abs(root.scrollTop - maxScrollTop);
          if (bottomDistance < SYNC_TUNING.contentEditScrollDeadband) return;

          cancelPreviewBottomStickAnimation(false);
          cancelPreviewCorrectionAnimation();
          cancelPreviewLiveFollowAnimation();
          if (bottomDistance < 160) {
            setPreviewScrollTopForContentEdit(maxScrollTop);
          } else {
            setPreviewScrollTopWithCorrection(
              maxScrollTop,
              SYNC_TUNING.contentEditBottomStickDuration,
            );
          }
          return;
        }

        if (
          Math.abs(root.scrollTop - safeTarget) <
          SYNC_TUNING.contentEditScrollDeadband
        ) {
          pendingCursorLineRef.current = undefined;
          return;
        }

        pendingCursorLineRef.current = undefined;
        cancelPreviewBottomStickAnimation(false);
        cancelPreviewCorrectionAnimation();
        cancelPreviewLiveFollowAnimation();

        if (Math.abs(root.scrollTop - safeTarget) < 160) {
          setPreviewScrollTopForContentEdit(safeTarget);
        } else {
          setPreviewScrollTopWithCorrection(
            safeTarget,
            SYNC_TUNING.cursorRevealSmoothDuration,
          );
        }
        return;
      }

      pendingCursorLineRef.current = undefined;
      setPreviewScrollTopWithCorrection(
        safeTarget,
        SYNC_TUNING.cursorRevealSmoothDuration,
      );
    },
    [
      cancelPreviewBottomStickAnimation,
      cancelPreviewCorrectionAnimation,
      cancelPreviewLiveFollowAnimation,
      getOrBuildScrollMap,
      isSplitMode,
      rebuildScrollMap,
      setPreviewScrollTopForContentEdit,
      setPreviewScrollTopWithCorrection,
    ],
  );

  const flushEditorContentSync = useCallback(() => {
    const pendingLine = pendingEditorContentLineRef.current;
    if (pendingLine === undefined) return;

    pendingEditorContentLineRef.current = undefined;
    pendingCursorLineRef.current = undefined;

    // Preview DOM 已经因为 markdown 变化而更新，此时旧 map 不可信。
    scrollMapDirtyRef.current = true;

    syncPreviewToCursorLine(pendingLine, {
      forceMap: true,
      fromContentEdit: true,
    });
  }, [syncPreviewToCursorLine]);

  const scheduleEditorContentSync = useCallback(() => {
    if (!isSplitMode) return;
    if (editorContentSyncFrameRef.current !== undefined) {
      window.cancelAnimationFrame(editorContentSyncFrameRef.current);
      editorContentSyncFrameRef.current = undefined;
    }

    window.clearTimeout(editorContentSyncTimerRef.current);

    // 等 Preview HTML commit + layout 基本稳定。
    editorContentSyncFrameRef.current = window.requestAnimationFrame(() => {
      editorContentSyncFrameRef.current = window.requestAnimationFrame(() => {
        editorContentSyncFrameRef.current = undefined;

        editorContentSyncTimerRef.current = window.setTimeout(() => {
          editorContentSyncTimerRef.current = undefined;
          flushEditorContentSync();
        }, 80);
      });
    });
  }, [flushEditorContentSync, isSplitMode]);

  const scheduleCursorSync = useCallback(
    (line: number) => {
      if (!isSplitMode) return;
      pendingCursorLineRef.current = line;
      if (cursorSyncFrameRef.current !== undefined) return;

      cursorSyncFrameRef.current = window.requestAnimationFrame(() => {
        cursorSyncFrameRef.current = undefined;
        const pendingLine = pendingCursorLineRef.current;
        if (pendingLine !== undefined) syncPreviewToCursorLine(pendingLine);
      });
    },
    [isSplitMode, syncPreviewToCursorLine],
  );

  const releaseActiveSource = useCallback(() => {
    if (!isSplitMode) return;
    activeScrollSourceRef.current = null;

    if (scrollMapDirtyRef.current && canRebuildScrollMapNow()) {
      scheduleScrollMapRebuild();
    }

    const pendingLine = pendingCursorLineRef.current;
    if (pendingLine !== undefined) {
      pendingCursorLineRef.current = undefined;

      if (activeSourceReleaseFrameRef.current !== undefined) {
        window.cancelAnimationFrame(activeSourceReleaseFrameRef.current);
      }
      activeSourceReleaseFrameRef.current = window.requestAnimationFrame(() => {
        activeSourceReleaseFrameRef.current = undefined;
        syncPreviewToCursorLine(pendingLine);
      });
    }
  }, [
    canRebuildScrollMapNow,
    isSplitMode,
    scheduleScrollMapRebuild,
    syncPreviewToCursorLine,
  ]);

  const markActiveSource = useCallback(
    (source: Exclude<ScrollSource, null>) => {
      activeScrollSourceRef.current = source;
      window.clearTimeout(scrollSourceReleaseTimerRef.current);
      scrollSourceReleaseTimerRef.current = window.setTimeout(
        releaseActiveSource,
        SYNC_TUNING.scrollSourceReleaseDelay,
      );
    },
    [releaseActiveSource],
  );

  const syncPreviewFromEditor = useCallback(() => {
    const view = editorViewRef.current;
    const root = previewRootRef.current;
    if (!isSplitMode || !view || !root) return;

    const editorScrollTop = view.scrollDOM.scrollTop;
    const editorMaxScrollTop = Math.max(
      0,
      view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight,
    );
    const previewMaxScrollTop = Math.max(
      0,
      root.scrollHeight - root.clientHeight,
    );

    if (isEditorAtBottom(view)) {
      startPreviewBottomStick();
      return;
    }

    const lineMap = getOrBuildScrollMap();
    if (
      !lineMap ||
      lineMap.lines.length < 2 ||
      lineMap.lines.length !== lineMap.previewYs.length
    ) {
      setPreviewScrollTopLive(
        mapByGlobalRatio(
          editorScrollTop,
          editorMaxScrollTop,
          previewMaxScrollTop,
        ),
      );
      return;
    }

    const sourceLine = getEditorTopVisibleLine(view);
    const semanticTarget = mapSourceLineToPreviewY(sourceLine, lineMap);
    if (semanticTarget == null) {
      setPreviewScrollTopLive(
        mapByGlobalRatio(
          editorScrollTop,
          editorMaxScrollTop,
          previewMaxScrollTop,
        ),
      );
      return;
    }

    const ratioTarget = mapByGlobalRatio(
      editorScrollTop,
      editorMaxScrollTop,
      previewMaxScrollTop,
    );
    const semanticWeight = clamp(
      SYNC_TUNING.editorToPreviewSemanticWeight,
      0,
      1,
    );
    const target =
      semanticTarget * semanticWeight + ratioTarget * (1 - semanticWeight);

    setPreviewScrollTopLive(clamp(target, 0, lineMap.previewMaxScrollTop));
  }, [getOrBuildScrollMap, isSplitMode, setPreviewScrollTopLive, startPreviewBottomStick]);

  const settleEditorFromPreview = useCallback(() => {
    const root = previewRootRef.current;
    const view = editorViewRef.current;
    if (!isSplitMode || !root || !view) return;

    const lineMap = getOrBuildScrollMap();
    if (
      !lineMap ||
      lineMap.previewYs.length < 2 ||
      lineMap.previewYs.length !== lineMap.lines.length
    )
      return;

    const previewScrollTop = root.scrollTop;
    const previewMaxScrollTop = Math.max(
      0,
      root.scrollHeight - root.clientHeight,
    );
    const editorMaxScrollTop = Math.max(
      0,
      view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight,
    );

    if (previewScrollTop >= previewMaxScrollTop - 2) {
      setEditorScrollTopProgrammatically(editorMaxScrollTop);
      return;
    }

    const line = mapPreviewYToSourceLine(previewScrollTop, lineMap);
    if (line == null) return;

    setEditorScrollToLineProgrammatically(line);
  }, [
    getOrBuildScrollMap,
    isSplitMode,
    setEditorScrollToLineProgrammatically,
    setEditorScrollTopProgrammatically,
  ]);

  const syncEditorFromPreview = useCallback(() => {
    const root = previewRootRef.current;
    const view = editorViewRef.current;
    if (!isSplitMode || !root || !view) return;

    const previewScrollTop = root.scrollTop;
    const previewMaxScrollTop = Math.max(
      0,
      root.scrollHeight - root.clientHeight,
    );
    const editorMaxScrollTop = Math.max(
      0,
      view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight,
    );

    if (previewScrollTop >= previewMaxScrollTop - 2) {
      setEditorScrollTopProgrammatically(editorMaxScrollTop);
    } else {
      setEditorScrollTopProgrammatically(
        mapByGlobalRatio(
          previewScrollTop,
          previewMaxScrollTop,
          editorMaxScrollTop,
        ),
      );
    }

    window.clearTimeout(previewSettleTimerRef.current);
    previewSettleTimerRef.current = window.setTimeout(() => {
      if (activeScrollSourceRef.current === "preview")
        settleEditorFromPreview();
    }, SYNC_TUNING.previewToEditorSettleDelay);
  }, [isSplitMode, setEditorScrollTopProgrammatically, settleEditorFromPreview]);

  const scheduleEditorToPreviewSync = useCallback(() => {
    if (!isSplitMode) return;
    if (editorToPreviewFrameRef.current !== undefined) return;

    editorToPreviewFrameRef.current = window.requestAnimationFrame(() => {
      editorToPreviewFrameRef.current = undefined;
      syncPreviewFromEditor();
    });
  }, [isSplitMode, syncPreviewFromEditor]);

  const schedulePreviewToEditorSync = useCallback(() => {
    if (!isSplitMode) return;
    if (previewToEditorFrameRef.current !== undefined) return;

    previewToEditorFrameRef.current = window.requestAnimationFrame(() => {
      previewToEditorFrameRef.current = undefined;
      syncEditorFromPreview();
    });
  }, [isSplitMode, syncEditorFromPreview]);

  const handlePreviewContentChange = useCallback(() => {
    if (!isSplitMode) return;
    invalidateScrollMap();

    // 这是输入 / Enter / 删除导致的 Preview DOM 更新。
    // 这条路径必须压过 bottom-stick，否则代码块末尾开始输入正文时会每个字跳一次。
    if (pendingEditorContentLineRef.current !== undefined) {
      scheduleEditorContentSync();
      return;
    }

    const view = editorViewRef.current;
    if (
      activeScrollSourceRef.current === "editor" &&
      view &&
      isEditorAtBottom(view)
    ) {
      if (previewContentChangeFrameRef.current !== undefined) {
        window.cancelAnimationFrame(previewContentChangeFrameRef.current);
      }
      previewContentChangeFrameRef.current = window.requestAnimationFrame(() => {
        previewContentChangeFrameRef.current = undefined;
        if (isSplitMode) startPreviewBottomStick();
      });
      return;
    }

    if (activeScrollSourceRef.current === "editor")
      scheduleEditorToPreviewSync();
    else if (activeScrollSourceRef.current === "preview")
      schedulePreviewToEditorSync();
  }, [
    invalidateScrollMap,
    isSplitMode,
    scheduleEditorContentSync,
    scheduleEditorToPreviewSync,
    schedulePreviewToEditorSync,
    startPreviewBottomStick,
  ]);

  const handleEditorViewChange = useCallback(
    (view: EditorView | null) => {
      editorViewRef.current = view;
      setEditorView(view);
      if (view) {
        const position = view.state.selection.main.head;
        const line = view.state.doc.lineAt(position);
        setCursorPosition({ line: line.number, column: position - line.from + 1 });
      }
      invalidateScrollMap();
    },
    [invalidateScrollMap],
  );

  const handleCursorPositionChange = useCallback((position: { line: number; column: number }) => {
    setCursorPosition((current) => current.line === position.line && current.column === position.column ? current : position);
  }, []);

  const handlePreviewRootReady = useCallback(
    (root: HTMLDivElement | null) => {
      previewRootRef.current = root;
      setPreviewRoot(root);
      invalidateScrollMap();
    },
    [invalidateScrollMap],
  );

  const handlePreviewSyncPositionChange = useCallback(
    (position: PreviewSyncPosition) => {
      if (!isSplitMode) return;
      if (position.source !== "cursor") return;
      latestCursorLineRef.current = position.line;
      scheduleCursorSync(position.line);
    },
    [isSplitMode, scheduleCursorSync],
  );

  const handleEditorContentEdit = useCallback(
    (line?: number) => {
      if (!isSplitMode || line == null) return;

      latestCursorLineRef.current = line;
      pendingEditorContentLineRef.current = line;

      // 输入文字不是“用户滚动 editor”，不要刷新 active-source release timer。
      // 但当 preview 不是用户滚动源时，仍记录 editor 是当前同步源。
      if (activeScrollSourceRef.current !== "preview")
        activeScrollSourceRef.current = "editor";

      invalidateScrollMap();
      scheduleEditorContentSync();
    },
    [invalidateScrollMap, isSplitMode, scheduleEditorContentSync],
  );

  const handleEditorPointerEnter = useCallback(() => {
    if (!isSplitMode) return;
    pointerAreaRef.current = "editor";
  }, [isSplitMode]);

  const handleEditorPointerLeave = useCallback(() => {
    if (!isSplitMode) return;
    if (pointerAreaRef.current === "editor") {
      pointerAreaRef.current = null;
      if (scrollMapDirtyRef.current) scheduleScrollMapRebuild();
    }
  }, [isSplitMode, scheduleScrollMapRebuild]);

  const handlePreviewPointerEnter = useCallback(() => {
    if (!isSplitMode) return;
    pointerAreaRef.current = "preview";
  }, [isSplitMode]);

  const handlePreviewPointerLeave = useCallback(() => {
    if (!isSplitMode) return;
    if (pointerAreaRef.current === "preview") {
      pointerAreaRef.current = null;
      if (scrollMapDirtyRef.current) scheduleScrollMapRebuild();
    }
  }, [isSplitMode, scheduleScrollMapRebuild]);

  useEffect(() => {
    onAssetObjectUrlsChangeRef.current = onAssetObjectUrlsChange;
  }, [onAssetObjectUrlsChange]);

  useEffect(() => {
    onMermaidRenderErrorsChangeRef.current = onMermaidRenderErrorsChange;
  }, [onMermaidRenderErrorsChange]);

  useEffect(() => {
    onMermaidValidationErrorsChangeRef.current = onMermaidValidationErrorsChange;
  }, [onMermaidValidationErrorsChange]);

  useEffect(() => {
    const validationRun = ++mermaidValidationRunRef.current;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void validateMermaidMarkdown(markdown)
        .then((errors) => {
          if (!cancelled && mermaidValidationRunRef.current === validationRun) {
            onMermaidValidationErrorsChangeRef.current?.(errors);
          }
        })
        .catch((error: unknown) => {
          if (cancelled || mermaidValidationRunRef.current !== validationRun) return;
          onMermaidValidationErrorsChangeRef.current?.([
            {
              index: -1,
              kind: 'syntax',
              message: error instanceof Error ? t('editor.mermaidValidationFailedDetails', { message: error.message }) : t('editor.mermaidValidationFailed'),
            },
          ]);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [markdown, t]);

  useEffect(() => {
    if (!onAssetObjectUrlsChangeRef.current) {
      return undefined;
    }
    if (assets.length === 0) {
      onAssetObjectUrlsChangeRef.current({});
      return undefined;
    }

    const assetsNeedingObjectUrls = assets.filter((asset) => !asset.publicUrl);
    if (assetsNeedingObjectUrls.length === 0) {
      onAssetObjectUrlsChangeRef.current({});
      return undefined;
    }

    let disposed = false;
    const objectUrls: Record<string, string> = {};

    void Promise.all(
      assetsNeedingObjectUrls.map(async (asset) => {
        const response = await fetch(
          buildApiUrl(`/assets/blob?key=${encodeURIComponent(asset.key)}`),
          {
            credentials: "include",
          },
        );
        if (!response.ok) return;

        const blob = await response.blob();
        if (disposed) return;

        objectUrls[asset.key] = URL.createObjectURL(blob);
      }),
    ).then(() => {
      if (!disposed) onAssetObjectUrlsChangeRef.current?.(objectUrls);
    });

    return () => {
      disposed = true;
      for (const url of Object.values(objectUrls)) {
        URL.revokeObjectURL(url);
      }
    };
  }, [assets]);

  useEffect(() => {
    invalidateScrollMap();
  }, [invalidateScrollMap, markdown]);

  useEffect(() => {
    if (!isSplitMode || !editorView || !previewRoot) return;
    scheduleCursorSync(latestCursorLineRef.current);
  }, [editorView, isSplitMode, previewRoot, scheduleCursorSync]);

  useEffect(() => {
    if (!isSplitMode || !editorView) return undefined;

    const handleEditorScroll = () => {
      if (suppressEditorScrollRef.current) return;

      if (isEditorAtBottom(editorView)) {
        // editor 已在底部时，bottom-stick controller 接管 preview。
      } else {
        cancelPreviewBottomStickAnimation(false);
        cancelPreviewCorrectionAnimation();
      }

      if (
        pointerAreaRef.current !== null &&
        pointerAreaRef.current !== "editor"
      )
        return;
      if (
        activeScrollSourceRef.current !== null &&
        activeScrollSourceRef.current !== "editor"
      )
        return;

      pointerAreaRef.current = "editor";
      markActiveSource("editor");
      scheduleEditorToPreviewSync();
    };

    const scrollDom = editorView.scrollDOM;
    scrollDom.addEventListener("scroll", handleEditorScroll, { passive: true });
    return () => scrollDom.removeEventListener("scroll", handleEditorScroll);
  }, [
    cancelPreviewBottomStickAnimation,
    cancelPreviewCorrectionAnimation,
    editorView,
    isSplitMode,
    markActiveSource,
    scheduleEditorToPreviewSync,
  ]);

  useEffect(() => {
    if (!isSplitMode || !previewRoot) return undefined;

    const handlePreviewScroll = () => {
      if (suppressPreviewScrollRef.current) return;

      cancelPreviewScrollAnimation();

      if (
        pointerAreaRef.current !== null &&
        pointerAreaRef.current !== "preview"
      )
        return;
      if (
        activeScrollSourceRef.current !== null &&
        activeScrollSourceRef.current !== "preview"
      )
        return;

      pointerAreaRef.current = "preview";
      markActiveSource("preview");
      schedulePreviewToEditorSync();
    };

    previewRoot.addEventListener("scroll", handlePreviewScroll, {
      passive: true,
    });
    return () => previewRoot.removeEventListener("scroll", handlePreviewScroll);
  }, [
    cancelPreviewScrollAnimation,
    isSplitMode,
    markActiveSource,
    previewRoot,
    schedulePreviewToEditorSync,
  ]);

  useEffect(() => {
    if (!isSplitMode) return undefined;
    const view = editorView;
    const root = previewRoot;
    if (typeof ResizeObserver === "undefined" || (!view && !root))
      return undefined;

    const observer = new ResizeObserver(invalidateScrollMap);
    if (view) observer.observe(view.scrollDOM);
    if (root) observer.observe(root);

    return () => observer.disconnect();
  }, [editorView, invalidateScrollMap, isSplitMode, previewRoot]);

  useEffect(() => {
    if (!isSplitMode) return undefined;
    const handleWindowResize = () => invalidateScrollMap();
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, [invalidateScrollMap, isSplitMode]);

  const clearScrollSyncWork = useCallback(() => {
    window.clearTimeout(scrollSourceReleaseTimerRef.current);
    window.clearTimeout(scrollMapRebuildTimerRef.current);
    window.clearTimeout(previewSettleTimerRef.current);
    window.clearTimeout(editorContentSyncTimerRef.current);
    scrollSourceReleaseTimerRef.current = undefined;
    scrollMapRebuildTimerRef.current = undefined;
    previewSettleTimerRef.current = undefined;
    editorContentSyncTimerRef.current = undefined;

    for (const frame of [
      editorToPreviewFrameRef.current,
      previewToEditorFrameRef.current,
      cursorSyncFrameRef.current,
      editorContentSyncFrameRef.current,
      previewSuppressReleaseFrameRef.current,
      editorSuppressReleaseFrameRef.current,
      activeSourceReleaseFrameRef.current,
      previewContentChangeFrameRef.current,
    ]) {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    }
    editorToPreviewFrameRef.current = undefined;
    previewToEditorFrameRef.current = undefined;
    cursorSyncFrameRef.current = undefined;
    editorContentSyncFrameRef.current = undefined;
    previewSuppressReleaseFrameRef.current = undefined;
    editorSuppressReleaseFrameRef.current = undefined;
    activeSourceReleaseFrameRef.current = undefined;
    previewContentChangeFrameRef.current = undefined;

    cancelPreviewScrollAnimation();
    activeScrollSourceRef.current = null;
    pointerAreaRef.current = null;
    suppressEditorScrollRef.current = false;
    suppressPreviewScrollRef.current = false;
    pendingCursorLineRef.current = undefined;
    pendingEditorContentLineRef.current = undefined;
    previewBottomStickActiveRef.current = false;
    scrollMapRef.current = undefined;
    scrollMapDirtyRef.current = true;
  }, [cancelPreviewScrollAnimation]);

  useEffect(() => {
    if (!isSplitMode) {
      clearScrollSyncWork();
      return undefined;
    }

    if (!editorView || !previewRoot) return undefined;
    scrollMapDirtyRef.current = true;
    activeScrollSourceRef.current = null;
    pointerAreaRef.current = null;
    let alignFrame = 0;
    const measureFrame = window.requestAnimationFrame(() => {
      editorView.requestMeasure();
      alignFrame = window.requestAnimationFrame(() => {
        if (!isSplitMode) return;
        rebuildScrollMap();
        syncPreviewToCursorLine(latestCursorLineRef.current, { forceMap: true });
      });
    });

    return () => {
      window.cancelAnimationFrame(measureFrame);
      if (alignFrame) window.cancelAnimationFrame(alignFrame);
      clearScrollSyncWork();
    };
  }, [clearScrollSyncWork, editorView, isSplitMode, previewRoot, rebuildScrollMap, syncPreviewToCursorLine]);

  useEffect(() => {
    return () => clearScrollSyncWork();
  }, [clearScrollSyncWork]);

  return (
    <>
    <div
      ref={workspaceRootRef}
      data-testid="article-markdown-workspace"
      className={mergeClasses(styles.root, !isSplitMode && styles.singleColumnRoot, workspaceWidth <= 720 && styles.compactWorkspace)}
      style={{ gridTemplateColumns: useInlineDrawer ? `minmax(0, 1fr) ${inlineDrawerOpen ? INLINE_DRAWER_WIDTH : 0}px` : "minmax(0, 1fr)" }}
    >
      <div className={styles.commandBar}>{commandBar}</div>
      <div className={styles.modeBar}>
        <TabList
          className={mergeClasses(styles.modeTabs, workspaceWidth <= 720 && styles.modeTabsCompact)}
          aria-label={t("editor.mode.label")}
          size="small"
          selectedValue={effectiveMode}
          onTabSelect={(_, data) => {
            const nextMode = data.value as MarkdownEditorMode;
            if (nextMode === "split" && splitUnavailable) return;
            setPreferredMode(nextMode);
          }}
        >
          <Tab value="live">{t("editor.mode.live")}</Tab>
          <Tab value="source">{t("editor.mode.source")}</Tab>
          <Tab value="split" disabled={splitUnavailable}>{t("editor.mode.split")}</Tab>
          <Tab value="preview">{t("editor.mode.preview")}</Tab>
        </TabList>
        <div className={styles.modeActions}>
          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement>
                <MenuButton className={mergeClasses(styles.modeMenuButton, workspaceWidth <= 720 && styles.modeMenuButtonCompact)} appearance="subtle" size="small" aria-label={t("editor.mode.label")}>
                {t(`editor.mode.${effectiveMode}`)}
              </MenuButton>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {(["live", "source", "split", "preview"] as const).map((mode) => (
                  <MenuItem
                    key={mode}
                    disabled={mode === "split" && splitUnavailable}
                    aria-checked={effectiveMode === mode}
                    onClick={() => setPreferredMode(mode)}
                  >
                    {t(`editor.mode.${mode}`)}
                  </MenuItem>
                ))}
              </MenuList>
            </MenuPopover>
          </Menu>
          {auxiliaryPanel ? (
            <Button
              className={styles.auxiliaryButton}
              appearance={auxiliaryPanelOpen && auxiliaryPanelTab === "assets" ? "primary" : "secondary"}
              icon={<ImageRegular />}
              size="small"
              aria-expanded={auxiliaryPanelOpen && auxiliaryPanelTab === "assets"}
              aria-pressed={auxiliaryPanelOpen && auxiliaryPanelTab === "assets"}
              onClick={() => { setAuxiliaryPanelTab("assets"); setAuxiliaryPanelOpen(!(auxiliaryPanelOpen && auxiliaryPanelTab === "assets")); }}
            >
              {t("editor.assetsTab")}
            </Button>
          ) : null}
          {auxiliaryPanel ? (
            <Button
              className={styles.auxiliaryButton}
              appearance={auxiliaryPanelOpen && auxiliaryPanelTab === "properties" ? "primary" : "secondary"}
              icon={<OptionsRegular />}
              size="small"
              aria-expanded={auxiliaryPanelOpen && auxiliaryPanelTab === "properties"}
              aria-pressed={auxiliaryPanelOpen && auxiliaryPanelTab === "properties"}
              onClick={() => { setAuxiliaryPanelTab("properties"); setAuxiliaryPanelOpen(!(auxiliaryPanelOpen && auxiliaryPanelTab === "properties")); }}
            >
              {t("editor.propertiesTab")}
            </Button>
          ) : null}
        </div>
      </div>
      {effectiveMode === "preview" ? null : (
        <div ref={setFormattingToolbarHost} className={styles.toolbarSlot} />
      )}
      <div
        ref={contentAreaRef}
        className={styles.contentArea}
        style={{ gridTemplateColumns: isSplitMode ? `minmax(0, ${splitRatio}fr) 10px minmax(0, ${100 - splitRatio}fr)` : "minmax(0, 1fr)" }}
      >
        <div
          className={mergeClasses(styles.column, effectiveMode === "preview" && styles.hiddenColumn)}
          inert={readOnly || undefined}
          onPointerEnter={handleEditorPointerEnter}
          onPointerLeave={handleEditorPointerLeave}
          onPointerDown={handleEditorPointerEnter}
          onTouchStart={handleEditorPointerEnter}
        >
          <MarkdownEditor
            value={markdown}
            onChange={onChange}
            mode={effectiveMode}
            compact={workspaceWidth <= 720}
            readOnly={readOnly}
            resolveResourceUrl={resolveResourceUrl}
            onPreviewSyncPositionChange={handlePreviewSyncPositionChange}
            onCursorPositionChange={handleCursorPositionChange}
            onEditorViewChange={handleEditorViewChange}
            onCompositionStateChange={onCompositionStateChange}
            onContentEdit={handleEditorContentEdit}
            editRequest={editRequest}
            onEditConsumed={(id) => {
              if (editRequest?.id === id && editRequest.documentKey === documentKey && editRequest.kind === "insert" && !editRequest.anchorId
                && auxiliaryPanelOpen && auxiliaryPanelTab === "assets" && !useInlineDrawer) {
                setAuxiliaryPanelOpen(false);
                const insertionView = editorViewRef.current;
                requestAnimationFrame(() => {
                  if (editorViewRef.current === insertionView) insertionView?.focus();
                });
              }
              onEditConsumed?.(id);
            }}
            onEditRejected={onEditRejected}
            onPasteImages={onPasteImages}
            onOpenAssets={auxiliaryPanel ? () => { setAuxiliaryPanelTab("assets"); setAuxiliaryPanelOpen(true); } : undefined}
            onSaveShortcut={onSaveShortcut}
            documentKey={documentKey}
            toolbarPortalTarget={effectiveMode === "preview" ? null : formattingToolbarHost}
          />
        </div>
        {isSplitMode ? (
          <div
            className={styles.splitSeparator}
            role="separator"
            aria-label={t("editor.splitResize")}
            aria-orientation="vertical"
            aria-valuemin={25}
            aria-valuemax={75}
            aria-valuenow={Math.round(splitRatio)}
            tabIndex={0}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              splitResizingRef.current = true;
              updateSplitFromPointer(event.clientX);
            }}
            onPointerMove={(event) => {
              if (splitResizingRef.current) updateSplitFromPointer(event.clientX);
            }}
            onPointerUp={finishSplitResize}
            onPointerCancel={finishSplitResize}
            onDoubleClick={() => {
              splitRatioRef.current = 50;
              setSplitRatio(50);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const change = event.key === "ArrowLeft" ? -5 : 5;
              const nextRatio = clamp(splitRatio + change, 25, 75);
              splitRatioRef.current = nextRatio;
              setSplitRatio(nextRatio);
            }}
          />
        ) : null}
        {effectiveMode === "split" || effectiveMode === "preview" ? (
          <div
            className={styles.column}
            onPointerEnter={handlePreviewPointerEnter}
            onPointerLeave={handlePreviewPointerLeave}
            onPointerDown={handlePreviewPointerEnter}
            onTouchStart={handlePreviewPointerEnter}
          >
            <Suspense fallback={<div className={styles.previewLoading} aria-hidden="true" />}>
              <MarkdownPreview
                markdown={markdown}
                resolveResourceUrl={resolveResourceUrl}
                fill
                onPreviewRootReady={handlePreviewRootReady}
                onPreviewContentChange={handlePreviewContentChange}
                onMermaidRenderErrorsChange={onMermaidRenderErrorsChange}
              />
            </Suspense>
          </div>
        ) : null}
      </div>
      <footer className={mergeClasses(styles.statusBar, workspaceWidth <= 720 && styles.statusBarCompact)} aria-label={t("editor.status.label")}>
        <span>{t("editor.status.markdown")} · {t("editor.status.characters", { count: Array.from(markdown).length })}</span>
        <span className={styles.statusLowPriority}>{t("editor.status.lines", { count: lineCount })}</span>
        <span>{t("editor.status.position", cursorPosition)}</span>
      </footer>
      {auxiliaryPanel && useInlineDrawer ? (
        <InlineDrawer
          className={styles.inlineDrawer}
          data-testid="article-inline-drawer"
          open={auxiliaryPanelOpen}
          inert={!auxiliaryPanelOpen || undefined}
          position="end"
          size="small"
          separator
        >
          <DrawerHeader>
            <DrawerHeaderTitle action={(
              <Tooltip content={t("editor.closeAuxiliaryPanel")} relationship="label">
                <Button appearance="subtle" icon={<DismissRegular />} aria-label={t("editor.closeAuxiliaryPanel")} onClick={() => setAuxiliaryPanelOpen(false)} />
              </Tooltip>
            )}>
              {t("editor.auxiliaryPanel")}
            </DrawerHeaderTitle>
          </DrawerHeader>
          <DrawerBody className={styles.drawerBody}><div ref={setInlineDrawerHost} className={styles.drawerPanelHost} /></DrawerBody>
        </InlineDrawer>
      ) : null}
    </div>
    {auxiliaryPanel && !useInlineDrawer ? (
      <OverlayDrawer
        open={auxiliaryPanelOpen}
        surfaceMotion={{ children: (_, props) => <OverlaySurfaceFade {...props}>{props.children}</OverlaySurfaceFade> }}
        onOpenChange={(_, data) => setAuxiliaryPanelOpen(data.open)}
        position="end"
        size="medium"
        unmountOnClose
      >
        <DrawerHeader>
          <DrawerHeaderTitle action={(
            <Tooltip content={t("editor.closeAuxiliaryPanel")} relationship="label">
              <Button appearance="subtle" icon={<DismissRegular />} aria-label={t("editor.closeAuxiliaryPanel")} onClick={() => setAuxiliaryPanelOpen(false)} />
            </Tooltip>
          )}>
            {t("editor.auxiliaryPanel")}
          </DrawerHeaderTitle>
        </DrawerHeader>
        <DrawerBody className={styles.drawerBody}><div ref={setOverlayDrawerHost} className={styles.drawerPanelHost} /></DrawerBody>
      </OverlayDrawer>
    ) : null}
    {auxiliaryPanel && auxiliaryPortalTarget ? createPortal(auxiliaryPanelContent, auxiliaryPortalTarget) : null}
    </>
  );
}
