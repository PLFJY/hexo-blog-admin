import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Popover, PopoverSurface, PopoverTrigger, Select, Spinner, Text, Title1, makeStyles, tokens } from '@fluentui/react-components'
import { DeleteRegular, ChevronDownRegular, ChevronRightRegular, FolderRegular, EyeOffRegular, EyeRegular } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { EmptyState } from '../components/EmptyState'
import { ErrorState } from '../components/ErrorState'
import { LoadingState } from '../components/LoadingState'
import { readListViewContext, useListViewContext } from '../lib/listViewContext'
import { getJson, sendJson } from '../lib/apiClient'
import { getCachedAdminIndex, setCachedAdminIndex } from '../lib/indexCache'
import type { BatchPostsResponse, PostContentResponse, PostFile, PostTreeNode, PostTreeResponse, TogglePostPublishedResponse } from '../shared/postTypes'
import { usePageStyles } from './pageStyles'

const usePostStyles = makeStyles({
  treeGrid: { display: 'grid', gap: tokens.spacingVerticalM },
  syncingIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    color: tokens.colorBrandForeground1,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    fontSize: tokens.fontSizeBase200,
  },
  folder: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    padding: tokens.spacingVerticalM,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: tokens.colorNeutralStroke2,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: tokens.colorNeutralStroke2,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
    minWidth: 0,
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
    },
  },
  folderToggle: { minWidth: 0, maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left' },
  folderHeader: {
    display: 'flex',
    gap: tokens.spacingHorizontalS,
    alignItems: 'center',
    minWidth: 0,
    '& > span': {
      overflowWrap: 'anywhere',
    },
  },
  childGrid: {
    display: 'grid',
    gap: tokens.spacingVerticalS,
    paddingLeft: tokens.spacingHorizontalL,
    minWidth: 0,
    '@media (max-width: 480px)': {
      paddingLeft: tokens.spacingHorizontalS,
    },
  },
  postCard: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    gap: tokens.spacingHorizontalM,
    alignItems: 'center',
    padding: tokens.spacingVerticalM,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transition: 'all 0.15s cubic-bezier(0.4, 0, 0.2, 1)',
    '@media (max-width: 600px)': {
      gridTemplateColumns: 'auto minmax(0, 1fr)',
      alignItems: 'start',
    },
    ':hover': {
      borderTopColor: tokens.colorNeutralStroke1Hover,
      borderRightColor: tokens.colorNeutralStroke1Hover,
      borderBottomColor: tokens.colorNeutralStroke1Hover,
      borderLeftColor: tokens.colorNeutralStroke1Hover,
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  postMeta: {
    display: 'grid',
    gap: '2px',
    minWidth: 0,
    '& > *': {
      overflowWrap: 'anywhere',
      whiteSpace: 'normal',
    },
  },
  titleButton: { justifyContent: 'flex-start', textAlign: 'left', padding: 0, minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', fontWeight: tokens.fontWeightSemibold },
  selectionCheckbox: { marginTop: tokens.spacingVerticalXS },
  postActions: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: tokens.spacingHorizontalS,
    '@media (max-width: 600px)': {
      gridColumn: '2',
      justifyContent: 'flex-start',
      marginTop: tokens.spacingVerticalS,
    },
  },
  bulkBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    marginTop: tokens.spacingVerticalM,
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  controls: { display: 'grid', gap: tokens.spacingVerticalM },
  controlRow: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: tokens.spacingHorizontalM, alignItems: 'end' },
  filterSelect: { minWidth: 0 },
  dangerPrimaryButton: {
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorPaletteRedBackground3,
    ':hover': { color: tokens.colorNeutralForegroundOnBrand, backgroundColor: tokens.colorPaletteRedForeground1 },
    ':disabled': {
      backgroundColor: tokens.colorNeutralBackgroundDisabled,
      color: tokens.colorNeutralForegroundDisabled,
      borderTopColor: tokens.colorNeutralStrokeDisabled,
      borderRightColor: tokens.colorNeutralStrokeDisabled,
      borderBottomColor: tokens.colorNeutralStrokeDisabled,
      borderLeftColor: tokens.colorNeutralStrokeDisabled,
    },
  },
  publishButton: {
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorPaletteGreenBackground3,
    ':hover': {
      color: tokens.colorNeutralForegroundOnBrand,
      backgroundColor: tokens.colorPaletteGreenForeground1,
    },
    ':disabled': {
      backgroundColor: tokens.colorNeutralBackgroundDisabled,
      color: tokens.colorNeutralForegroundDisabled,
    },
  },
  popoverSurface: { display: 'grid', gap: tokens.spacingVerticalM, width: 'min(320px, calc(100vw - 32px))' },
  confirmActions: { display: 'flex', justifyContent: 'flex-end', gap: tokens.spacingHorizontalS },
})

type PostsState =
  | { status: 'loading' }
  | { status: 'ready'; index: PostTreeResponse; openingRelativeId?: string; deletingRelativeId?: string; togglingRelativeId?: string; batchAction?: 'delete' | 'publish' | 'unpublish'; confirmBatchAction?: 'delete' | 'publish' | 'unpublish'; selectedRelativeIds: string[]; query: string; filter: 'all' | 'published' | 'unpublished'; sort: 'published' | 'title'; message?: string; syncing?: boolean }
  | { status: 'error'; message: string }

type PostsLocationState = {
  message?: string
}

const listContextKey = 'posts-list-context'
const defaultView = { query: '', filter: 'all', sort: 'published', collapsedFolders: [] as string[] }

type TreeProps = {
  collapsedFolders: ReadonlySet<string>
  onToggleFolder: (id: string) => void
  nodes: PostTreeNode[]
  postsById: Map<string, PostFile>
  onOpen: (post: PostFile) => void
  onDelete: (post: PostFile) => void
  onTogglePublished: (post: PostFile, published: boolean) => void
  selectedRelativeIds: ReadonlySet<string>
  onToggleSelect: (post: PostFile) => void
  batchBusy?: boolean
  openingRelativeId?: string
  deletingRelativeId?: string
  togglingRelativeId?: string
}

const isPostPublished = (post: PostFile) => (typeof post.published === 'boolean' ? post.published : post.metadata?.published !== false)

function filterPostTree(nodes: PostTreeNode[], postsById: Map<string, PostFile>, predicate: (post: PostFile) => boolean, sort: 'published' | 'title'): PostTreeNode[] {
  const filtered = nodes.flatMap((node) => {
    if (node.type === 'folder') {
      const children = filterPostTree(node.children ?? [], postsById, predicate, sort)
      return children.length ? [{ ...node, children }] : []
    }
    const post = (node.postRef ? postsById.get(node.postRef) : undefined) ?? node.post
    return post && predicate(post) ? [node] : []
  })
  if (sort === 'published') return filtered
  return filtered.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'folder' ? -1 : 1
    if (left.type === 'folder' && right.type === 'folder') return left.name.localeCompare(right.name)
    const leftPost = (left.postRef ? postsById.get(left.postRef) : undefined) ?? left.post
    const rightPost = (right.postRef ? postsById.get(right.postRef) : undefined) ?? right.post
    if (!leftPost || !rightPost) return 0
    return leftPost.title.localeCompare(rightPost.title)
  })
}

function publishedTimestamp(value?: string) {
  const timestamp = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(timestamp) ? timestamp : 0
}

function sortTreeByPublishedAt(nodes: PostTreeNode[]): PostTreeNode[] {
  return [...nodes].sort((left, right) => {
    const dateDiff = publishedTimestamp(right.sortPublishedAt) - publishedTimestamp(left.sortPublishedAt)
    if (dateDiff !== 0) return dateDiff
    if (left.type !== right.type) return left.type === 'folder' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
}

function refreshTreeSortDates(nodes: PostTreeNode[], postsById: Map<string, PostFile>): PostTreeNode[] {
  return sortTreeByPublishedAt(nodes.flatMap((node) => {
    if (node.type === 'folder') {
      const children = refreshTreeSortDates(node.children ?? [], postsById)
      if (children.length === 0) return []
      const sortPublishedAt = children.reduce<string | undefined>((earliest, child) => {
        if (!earliest) return child.sortPublishedAt
        if (!child.sortPublishedAt) return earliest
        return publishedTimestamp(child.sortPublishedAt) < publishedTimestamp(earliest) ? child.sortPublishedAt : earliest
      }, undefined)
      return [{ ...node, sortPublishedAt, children }]
    }
    const post = (node.postRef ? postsById.get(node.postRef) : undefined) ?? node.post
    if (!post) return []
    return [{ ...node, sortPublishedAt: post.metadata?.publishedAt ?? post.publishedAt ?? post.date }]
  }))
}

function PostTree({ collapsedFolders, onToggleFolder, nodes, postsById, onOpen, onDelete, onTogglePublished, selectedRelativeIds, onToggleSelect, batchBusy, openingRelativeId, deletingRelativeId, togglingRelativeId }: TreeProps) {
  const localStyles = usePostStyles()
  if (nodes.length === 0) return null
  return (
    <div className={localStyles.treeGrid}>
      {nodes.map((node) =>
        node.type === 'folder' ? (
          <section className={localStyles.folder} key={node.id} data-post-tree-node={`folder:${node.id}`}>
            <div className={localStyles.folderHeader}>
              <Button className={localStyles.folderToggle} appearance="subtle" icon={collapsedFolders.has(node.id) ? <ChevronRightRegular /> : <ChevronDownRegular />} aria-expanded={!collapsedFolders.has(node.id)} onClick={() => onToggleFolder(node.id)}><FolderRegular /> {node.name}</Button>
              {node.sortPublishedAt ? <Text size={200}>{node.sortPublishedAt}</Text> : null}
            </div>
            {!collapsedFolders.has(node.id) ? <div className={localStyles.childGrid}>
              <PostTree collapsedFolders={collapsedFolders} onToggleFolder={onToggleFolder} nodes={node.children ?? []} postsById={postsById} onOpen={onOpen} onDelete={onDelete} onTogglePublished={onTogglePublished} selectedRelativeIds={selectedRelativeIds} onToggleSelect={onToggleSelect} batchBusy={batchBusy} openingRelativeId={openingRelativeId} deletingRelativeId={deletingRelativeId} togglingRelativeId={togglingRelativeId} />
            </div> : null}
          </section>
        ) : (() => {
          const post = (node.postRef ? postsById.get(node.postRef) : undefined) ?? node.post
          return post ? (
          <PostCard
            key={node.id}
            post={post}
            onOpen={onOpen}
            onDelete={onDelete}
            onTogglePublished={onTogglePublished}
            selected={selectedRelativeIds.has(post.relativeId)}
            onToggleSelect={() => onToggleSelect(post)}
            batchBusy={batchBusy}
            opening={openingRelativeId === post.relativeId}
            deleting={deletingRelativeId === post.relativeId}
            toggling={togglingRelativeId === post.relativeId}
          />
          ) : null
        })(),
      )}
    </div>
  )
}

function PostCard({
  post,
  opening,
  deleting,
  toggling,
  onOpen,
  onDelete,
  onTogglePublished,
  selected,
  onToggleSelect,
  batchBusy,
}: {
  post: PostFile
  opening?: boolean
  deleting?: boolean
  toggling?: boolean
  onOpen: (post: PostFile) => void
  onDelete: (post: PostFile) => void
  onTogglePublished: (post: PostFile, published: boolean) => void
  selected: boolean
  onToggleSelect: () => void
  batchBusy?: boolean
}) {
  const styles = usePostStyles()
  const { t } = useTranslation()
  const published = isPostPublished(post)
  return (
    <article className={styles.postCard} data-post-tree-node={`post:${post.relativeId}`}>
      <Checkbox className={styles.selectionCheckbox} checked={selected} onChange={onToggleSelect} disabled={batchBusy} aria-label={post.title} />
      <span className={styles.postMeta}>
        <Button className={styles.titleButton} appearance="subtle" disabled={batchBusy || opening || deleting || toggling} onClick={() => onOpen(post)}>{post.title}</Button>
        <Text size={200} truncate>{post.relativeId}</Text>
        <Text size={200}>{post.metadata?.publishedAt ?? post.publishedAt ?? post.date ?? '-'} · {published ? t('posts.publishedStatus') : t('posts.unpublishedStatus')}</Text>
      </span>
      <span className={styles.postActions}>
        <TogglePublishedPopover
          disabled={batchBusy || opening || deleting || toggling}
          busy={toggling}
          published={published}
          onConfirm={() => onTogglePublished(post, !published)}
        />
        <DeletePostPopover disabled={batchBusy || opening || deleting || toggling} busy={deleting} onConfirm={() => onDelete(post)} />
      </span>
    </article>
  )
}

export function PostsPage() {
  const styles = usePageStyles()
  const localStyles = usePostStyles()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [savedView] = useState(() => readListViewContext(listContextKey, defaultView).view)
  const [collapsedFolders, setCollapsedFolders] = useState(savedView.collapsedFolders)
  const [state, setState] = useState<PostsState>({ status: 'loading' })
  const viewContext = useMemo(() => state.status === 'ready' ? { query: state.query, filter: state.filter, sort: state.sort, collapsedFolders } : null, [state, collapsedFolders])
  useListViewContext(listContextKey, viewContext)
  const restoredFilters = useMemo(() => ({ query: savedView.query, filter: ['all', 'published', 'unpublished'].includes(savedView.filter) ? savedView.filter as 'all' | 'published' | 'unpublished' : 'all' as const, sort: savedView.sort === 'title' ? 'title' as const : 'published' as const }), [savedView])
  const locationState = location.state as PostsLocationState | null
  const requestSequence = useRef(0)
  const postsById = useMemo(
    () => new Map((state.status === 'ready' ? state.index.posts : []).map((post) => [post.relativeId, post])),
    [state],
  )
  const selectedRelativeIds = new Set(state.status === 'ready' ? state.selectedRelativeIds : [])
  const matchesFilters = (post: PostFile) => {
    if (state.status !== 'ready') return false
    const query = state.query.trim().toLocaleLowerCase()
    const textMatches = !query || [post.title, post.relativeId, post.path, post.folderPath ?? ''].some((value) => value.toLocaleLowerCase().includes(query))
    const statusMatches = state.filter === 'all' || isPostPublished(post) === (state.filter === 'published')
    return textMatches && statusMatches
  }
  const visiblePosts = state.status === 'ready'
    ? state.index.posts.filter(matchesFilters).sort((left, right) => state.sort === 'title' ? left.title.localeCompare(right.title) : 0)
    : []
  const filteredTree = state.status === 'ready' ? filterPostTree(state.index.tree, postsById, matchesFilters, state.sort) : []

  const load = useCallback(() => {
    const requestId = ++requestSequence.current
    const cached = getCachedAdminIndex()
    if (cached) {
      setState((current) => current.status === 'ready'
        ? { ...current, index: cached, syncing: true }
        : { status: 'ready', index: cached, selectedRelativeIds: [], ...restoredFilters, message: locationState?.message, syncing: true })
    } else {
      setState({ status: 'loading' })
    }

    void getJson<PostTreeResponse>('/posts/tree')
      .then((index) => {
        if (requestId !== requestSequence.current) return
        setCachedAdminIndex(index)
        setState((current) => current.status === 'ready'
          ? { ...current, index, selectedRelativeIds: current.selectedRelativeIds.filter((id) => index.posts.some((post) => post.relativeId === id)), syncing: false }
          : { status: 'ready', index, selectedRelativeIds: [], ...restoredFilters, message: locationState?.message, syncing: false })
      })
      .catch((error: unknown) => {
        if (requestId !== requestSequence.current) return
        const message = error instanceof Error ? error.message : 'Unknown error'
        setState((current) => (current.status === 'ready' ? { ...current, syncing: false, message } : { status: 'error', message }))
      })
  }, [locationState?.message, restoredFilters])

  const openPost = (post: PostFile) => {
    if (state.status !== 'ready') return
    setState((current) => current.status === 'ready' ? { ...current, openingRelativeId: post.relativeId, message: undefined } : current)
    navigate(`/posts/edit?relativeId=${encodeURIComponent(post.relativeId)}`)
  }

  const deletePost = (post: PostFile) => {
    if (state.status !== 'ready') return
    setState((current) => current.status === 'ready' ? { ...current, deletingRelativeId: post.relativeId, message: undefined } : current)
    void getJson<PostContentResponse>(`/posts/content?relativeId=${encodeURIComponent(post.relativeId)}`)
      .then((currentPost) => {
        if (!currentPost.sha) throw new Error(t('posts.sourceRevisionMissing'))
        return sendJson<{ commitSha: string }>('/posts/delete', 'POST', { relativeId: post.relativeId, expectedSha: currentPost.sha })
      })
      .then((response) => {
        requestSequence.current += 1
        setState((current) => {
          if (current.status !== 'ready') return current
          const removed = new Set([post.relativeId])
          const posts = current.index.posts.filter((item) => item.relativeId !== post.relativeId)
          const index = { ...current.index, posts, tree: refreshTreeSortDates(removePostsFromTree(current.index.tree, removed), new Map(posts.map((item) => [item.relativeId, item]))) }
          setCachedAdminIndex(index)
          return { ...current, index, selectedRelativeIds: current.selectedRelativeIds.filter((id) => id !== post.relativeId), deletingRelativeId: undefined, message: t('posts.deleteSuccess', { commitSha: response.commitSha }) }
        })
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, deletingRelativeId: undefined, message: error instanceof Error ? error.message : 'Unknown error' } : current))
  }

  const togglePostSelection = (post: PostFile) => {
    if (state.status !== 'ready' || state.batchAction) return
    const selected = new Set(state.selectedRelativeIds)
    if (selected.has(post.relativeId)) selected.delete(post.relativeId)
    else selected.add(post.relativeId)
    setState((current) => current.status === 'ready' ? { ...current, selectedRelativeIds: Array.from(selected) } : current)
  }

  const selectAllPosts = () => {
    if (state.status !== 'ready' || state.batchAction) return
    const allSelected = visiblePosts.length > 0 && visiblePosts.every((post) => state.selectedRelativeIds.includes(post.relativeId))
    setState((current) => current.status === 'ready' ? { ...current, selectedRelativeIds: allSelected ? current.selectedRelativeIds.filter((id) => !visiblePosts.some((post) => post.relativeId === id)) : Array.from(new Set([...current.selectedRelativeIds, ...visiblePosts.map((post) => post.relativeId)])) } : current)
  }

  const patchPostPublished = (nodes: PostTreeNode[], relativeId: string, published: boolean): PostTreeNode[] =>
    nodes.map((node) =>
      node.type === 'folder'
        ? { ...node, children: patchPostPublished(node.children ?? [], relativeId, published) }
        : (node.postRef === relativeId || node.post?.relativeId === relativeId) && node.post
          ? { ...node, post: { ...node.post, published, metadata: { ...node.post.metadata, published } } }
          : node,
    )

  const patchPostPublishedMany = (nodes: PostTreeNode[], relativeIds: ReadonlySet<string>, published: boolean): PostTreeNode[] =>
    nodes.map((node) =>
      node.type === 'folder'
        ? { ...node, children: patchPostPublishedMany(node.children ?? [], relativeIds, published) }
        : (relativeIds.has(node.postRef ?? node.post?.relativeId ?? '') && node.post)
          ? { ...node, post: { ...node.post, published, metadata: { ...node.post.metadata, published } } }
          : node,
    )

  const removePostsFromTree = (nodes: PostTreeNode[], relativeIds: ReadonlySet<string>): PostTreeNode[] =>
    nodes
      .map((node) => node.type === 'folder' ? { ...node, children: removePostsFromTree(node.children ?? [], relativeIds) } : node)
      .filter((node) => node.type === 'post' ? !relativeIds.has(node.postRef ?? node.post?.relativeId ?? '') : (node.children?.length ?? 0) > 0)

  const batchDeletePosts = () => {
    if (state.status !== 'ready' || state.selectedRelativeIds.length === 0 || state.batchAction) return
    if (state.confirmBatchAction !== 'delete') {
      setState((current) => current.status === 'ready' ? { ...current, confirmBatchAction: 'delete' } : current)
      return
    }
    const ids = state.selectedRelativeIds
    setState((current) => current.status === 'ready' ? { ...current, batchAction: 'delete', confirmBatchAction: undefined, message: undefined } : current)
    void sendJson<BatchPostsResponse>('/posts/batch', 'POST', { relativeIds: ids, action: 'delete' })
      .then((response) => {
        requestSequence.current += 1
        const removed = new Set(response.relativeIds)
        setState((current) => {
          if (current.status !== 'ready') return current
          const posts = current.index.posts.filter((post) => !removed.has(post.relativeId))
          const nextIndex = { ...current.index, posts, tree: refreshTreeSortDates(removePostsFromTree(current.index.tree, removed), new Map(posts.map((post) => [post.relativeId, post]))) }
          setCachedAdminIndex(nextIndex)
          return { ...current, index: nextIndex, selectedRelativeIds: [], batchAction: undefined, message: t('posts.batchDeleteSuccess', { count: removed.size, commitSha: response.commitSha }) }
        })
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, batchAction: undefined, message: error instanceof Error ? error.message : 'Unknown error' } : current))
  }

  const batchTogglePublished = (published: boolean) => {
    if (state.status !== 'ready' || state.selectedRelativeIds.length === 0 || state.batchAction) return
    const action = published ? 'publish' : 'unpublish'
    if (state.confirmBatchAction !== action) {
      setState((current) => current.status === 'ready' ? { ...current, confirmBatchAction: action } : current)
      return
    }
    const ids = state.selectedRelativeIds
    setState((current) => current.status === 'ready' ? { ...current, batchAction: action, confirmBatchAction: undefined, message: undefined } : current)
    void sendJson<BatchPostsResponse>('/posts/batch', 'POST', { relativeIds: ids, action: 'published', published })
      .then((response) => {
        requestSequence.current += 1
        const selected = new Set(response.relativeIds)
        setState((current) => {
          if (current.status !== 'ready') return current
          const nextIndex = { ...current.index, posts: current.index.posts.map((post) => selected.has(post.relativeId) ? { ...post, published, metadata: { ...post.metadata, published } } : post), tree: patchPostPublishedMany(current.index.tree, selected, published) }
          setCachedAdminIndex(nextIndex)
          return { ...current, index: nextIndex, selectedRelativeIds: [], batchAction: undefined, message: t('posts.batchPublishedToggleSuccess', { count: selected.size, status: published ? t('posts.publishedStatus') : t('posts.unpublishedStatus'), commitSha: response.commitSha }) }
        })
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, batchAction: undefined, message: error instanceof Error ? error.message : 'Unknown error' } : current))
  }

  const togglePostPublished = (post: PostFile, published: boolean) => {
    if (state.status !== 'ready') return
    setState((current) => current.status === 'ready' ? { ...current, togglingRelativeId: post.relativeId, message: undefined } : current)
    void sendJson<TogglePostPublishedResponse>('/posts/published', 'POST', { relativeId: post.relativeId, published })
      .then((response) => {
        setState((current) => {
          if (current.status !== 'ready') return current
          const nextIndex = { ...current.index, posts: current.index.posts.map((item) => item.relativeId === response.relativeId ? { ...item, published: response.published, metadata: { ...item.metadata, published: response.published } } : item), tree: patchPostPublished(current.index.tree, response.relativeId, response.published) }
          setCachedAdminIndex(nextIndex)
          return { ...current, index: nextIndex, togglingRelativeId: undefined, message: t('posts.publishedToggleSuccess', { status: response.published ? t('posts.publishedStatus') : t('posts.unpublishedStatus'), commitSha: response.commitSha }) }
        })
      })
      .catch((error: unknown) => setState((current) => current.status === 'ready' ? { ...current, togglingRelativeId: undefined, message: error instanceof Error ? error.message : 'Unknown error' } : current))
  }

  useEffect(() => {
    queueMicrotask(load)
  }, [load])

  useEffect(() => {
    if (!locationState) return
    if (locationState?.message) {
      queueMicrotask(() => {
        setState((current) => (current.status === 'ready' ? { ...current, message: locationState.message } : current))
      })
    }
    navigate('/posts', { replace: true, state: null })
  }, [locationState, navigate])
  if (state.status === 'loading') return <LoadingState />
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={load} />

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div style={{ display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM }}>
          <Title1>{t('posts.title')}</Title1>
          {state.status === 'ready' && state.syncing && (
            <div className={localStyles.syncingIndicator}>
              <Spinner size="tiny" />
              <Text size={200}>{t('dashboard.syncing')}</Text>
            </div>
          )}
        </div>
        <Button onClick={load} disabled={state.syncing || Boolean(state.batchAction)} icon={state.syncing ? <Spinner size="tiny" /> : undefined}>{t('posts.refresh')}</Button>
      </header>
      {state.message ? <section className={localStyles.folder}><Text role="status">{state.message}</Text></section> : null}
      {state.index.posts.length === 0 ? (
        <EmptyState title={t('posts.emptyTitle')} description={t('posts.emptyDescription')} />
      ) : (
        <section className={styles.card}>
          <div className={localStyles.controls}>
            <div className={localStyles.controlRow}>
              <Field label={t('posts.search')}>
                <Input aria-label={t('posts.search')} value={state.query} onChange={(_, data) => setState((current) => current.status === 'ready' ? { ...current, query: data.value, selectedRelativeIds: [] } : current)} />
              </Field>
              <Field label={t('posts.statusFilter')} className={localStyles.filterSelect}>
                <Select value={state.filter} onChange={(_, data) => setState((current) => current.status === 'ready' ? { ...current, filter: data.value as 'all' | 'published' | 'unpublished', selectedRelativeIds: [] } : current)}>
                  <option value="all">{t('posts.statusAll')}</option>
                  <option value="published">{t('posts.publishedStatus')}</option>
                  <option value="unpublished">{t('posts.unpublishedStatus')}</option>
                </Select>
              </Field>
              <Field label={t('posts.sort')} className={localStyles.filterSelect}>
                <Select value={state.sort} onChange={(_, data) => setState((current) => current.status === 'ready' ? { ...current, sort: data.value as 'published' | 'title', selectedRelativeIds: [] } : current)}>
                  <option value="published">{t('posts.sortPublished')}</option>
                  <option value="title">{t('posts.sortTitle')}</option>
                </Select>
              </Field>
            </div>
          </div>
          <div className={localStyles.bulkBar}>
            <Checkbox checked={visiblePosts.length > 0 && visiblePosts.every((post) => state.selectedRelativeIds.includes(post.relativeId))} disabled={visiblePosts.length === 0 || Boolean(state.batchAction)} onChange={selectAllPosts} label={t('posts.selectAll')} />
            <Text>{t('posts.selectedCount', { count: state.selectedRelativeIds.length })}</Text>
            {state.selectedRelativeIds.length > 0 ? <>
              <Button appearance="subtle" disabled={Boolean(state.batchAction)} onClick={() => setState((current) => current.status === 'ready' ? { ...current, selectedRelativeIds: [] } : current)}>{t('posts.clearSelection')}</Button>
              <Button appearance="secondary" disabled={Boolean(state.batchAction)} icon={state.batchAction === 'delete' ? <Spinner size="tiny" /> : <DeleteRegular />} onClick={batchDeletePosts}>{t('posts.deleteSelected')}</Button>
              <Button disabled={Boolean(state.batchAction)} icon={state.batchAction === 'publish' ? <Spinner size="tiny" /> : <EyeRegular />} onClick={() => batchTogglePublished(true)}>{t('posts.publishSelected')}</Button>
              <Button disabled={Boolean(state.batchAction)} icon={state.batchAction === 'unpublish' ? <Spinner size="tiny" /> : <EyeOffRegular />} onClick={() => batchTogglePublished(false)}>{t('posts.unpublishSelected')}</Button>
            </> : null}
          </div>
          <PostTree
            collapsedFolders={new Set(collapsedFolders)}
            onToggleFolder={(id) => setCollapsedFolders((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
            nodes={filteredTree}
            postsById={postsById}
            onOpen={openPost}
            onDelete={deletePost}
            onTogglePublished={togglePostPublished}
            selectedRelativeIds={selectedRelativeIds}
            onToggleSelect={togglePostSelection}
            batchBusy={Boolean(state.batchAction)}
            openingRelativeId={state.openingRelativeId}
            deletingRelativeId={state.deletingRelativeId}
            togglingRelativeId={state.togglingRelativeId}
          />
          {visiblePosts.length === 0 ? <Text>{t('posts.noResults')}</Text> : null}
        </section>
      )}
      <Dialog open={Boolean(state.confirmBatchAction)} modalType="modal" onOpenChange={(_, data) => !state.batchAction && !data.open && setState((current) => current.status === 'ready' ? { ...current, confirmBatchAction: undefined } : current)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{state.confirmBatchAction === 'delete' ? t('posts.confirmBatchDeleteTitle') : state.confirmBatchAction === 'publish' ? t('posts.confirmBatchPublishTitle') : t('posts.confirmBatchUnpublishTitle')}</DialogTitle>
            <DialogContent>{state.confirmBatchAction === 'delete'
              ? t('posts.confirmBatchDeleteDescription', { count: state.selectedRelativeIds.length })
              : state.confirmBatchAction === 'publish'
                ? t('posts.confirmBatchPublishDescription', { count: state.selectedRelativeIds.length })
                : t('posts.confirmBatchUnpublishDescription', { count: state.selectedRelativeIds.length })}</DialogContent>
            <DialogActions className={localStyles.confirmActions}>
              <Button onClick={() => setState((current) => current.status === 'ready' ? { ...current, confirmBatchAction: undefined } : current)}>{t('actions.cancel')}</Button>
              <Button appearance={state.confirmBatchAction === 'delete' ? 'primary' : 'secondary'} className={state.confirmBatchAction === 'delete' ? localStyles.dangerPrimaryButton : undefined} icon={state.confirmBatchAction === 'delete' ? <DeleteRegular /> : <EyeRegular />} onClick={() => state.confirmBatchAction === 'delete' ? batchDeletePosts() : batchTogglePublished(state.confirmBatchAction === 'publish')}>
                {state.confirmBatchAction === 'delete' ? t('posts.deleteSelected') : state.confirmBatchAction === 'publish' ? t('posts.publishSelected') : t('posts.unpublishSelected')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
  )
}

function TogglePublishedPopover({
  disabled,
  busy,
  published,
  onConfirm,
}: {
  disabled?: boolean
  busy?: boolean
  published: boolean
  onConfirm: () => void
}) {
  const styles = usePostStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const icon = busy ? <Spinner size="tiny" /> : published ? <EyeOffRegular /> : <EyeRegular />
  return (
    <Popover open={open} onOpenChange={(_, data) => setOpen(data.open)}>
      <PopoverTrigger disableButtonEnhancement>
        <Button
          appearance="secondary"
          icon={icon}
          disabled={disabled}
        >
          {published ? t('posts.unpublishPost') : t('posts.publishPost')}
        </Button>
      </PopoverTrigger>
      <PopoverSurface className={styles.popoverSurface}>
        <Text weight="semibold">{published ? t('posts.confirmUnpublishTitle') : t('posts.confirmPublishTitle')}</Text>
        <Text>{published ? t('posts.confirmUnpublishDescription') : t('posts.confirmPublishDescription')}</Text>
        <div className={styles.confirmActions}>
          <Button onClick={() => setOpen(false)}>{t('actions.cancel')}</Button>
          <Button
            appearance={published ? 'secondary' : 'primary'}
            className={published ? undefined : styles.publishButton}
            icon={published ? <EyeOffRegular /> : <EyeRegular />}
            onClick={() => { setOpen(false); onConfirm() }}
          >
            {published ? t('posts.unpublishPost') : t('posts.publishPost')}
          </Button>
        </div>
      </PopoverSurface>
    </Popover>
  )
}

function DeletePostPopover({ disabled, busy, onConfirm }: { disabled?: boolean; busy?: boolean; onConfirm: () => void }) {
  const styles = usePostStyles()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button appearance="subtle" icon={busy ? <Spinner size="tiny" /> : <DeleteRegular />} disabled={disabled} aria-label={t('actions.delete')} title={t('actions.delete')} onClick={() => setOpen(true)} />
      <Dialog open={open} modalType="modal" onOpenChange={(_, data) => !disabled && setOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('posts.confirmDeleteTitle')}</DialogTitle>
            <DialogContent>{t('posts.confirmDeleteDescription')}</DialogContent>
            <DialogActions className={styles.confirmActions}>
              <Button onClick={() => setOpen(false)}>{t('actions.cancel')}</Button>
              <Button appearance="primary" className={styles.dangerPrimaryButton} icon={<DeleteRegular />} onClick={() => { setOpen(false); onConfirm() }}>{t('actions.delete')}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  )
}
