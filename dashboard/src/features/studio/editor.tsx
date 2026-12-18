/**
 * The document area's editor: Tiptap React with a compact toolbar and the image controls the
 * contract asks for (insert, caption, alt, alignment, and a deep link to the Image Studio).
 *
 * The toolbar is the only place that drives the editor; the JSON is owned by the screen, which
 * passes `onUpdate` the JSON and the HTML. Saving is not this component's job.
 */
import { useEffect, useMemo, useState } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import type { JSONContent } from '@tiptap/core'
import {
  AlignCenter,
  AlignEndHorizontal,
  AlignLeft,
  Bold,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Rows3,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
} from 'lucide-react'
import { Link as RouterLink } from '@tanstack/react-router'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useStudioT } from './messages'
import { buildExtensions, type FigureAlign } from './extensions'

export type DraftUpdate = { json: JSONContent; html: string }

export function useStudioEditor(options: {
  content: string
  placeholder: string
  onUpdate: (update: DraftUpdate) => void
}) {
  const { content, placeholder, onUpdate } = options
  const extensions = useMemo(() => buildExtensions(placeholder), [placeholder])
  return useEditor({
    extensions,
    content,
    editorProps: {
      attributes: {
        class: 'rm-studio-content',
        'aria-label': placeholder,
        role: 'textbox',
        'aria-multiline': 'true',
      },
    },
    onUpdate: ({ editor }) => onUpdate({ json: editor.getJSON(), html: editor.getHTML() }),
  })
}

/** The block type of the current selection, as the toolbar select's value. */
type BlockValue = 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullets' | 'numbers' | 'quote'

function blockValueOf(editor: Editor): BlockValue {
  if (editor.isActive('heading', { level: 1 })) return 'h1'
  if (editor.isActive('heading', { level: 2 })) return 'h2'
  if (editor.isActive('heading', { level: 3 })) return 'h3'
  if (editor.isActive('bulletList')) return 'bullets'
  if (editor.isActive('orderedList')) return 'numbers'
  if (editor.isActive('blockquote')) return 'quote'
  return 'paragraph'
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
  testId,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
  testId?: string
}) {
  return (
    <Button
      type='button'
      size='sm'
      variant={active ? 'secondary' : 'ghost'}
      className='size-8 shrink-0 p-0'
      aria-label={label}
      aria-pressed={active ? true : undefined}
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      {children}
    </Button>
  )
}

export function StudioToolbar({ editor }: { editor: Editor }) {
  const tt = useStudioT()
  const { t } = useI18n()
  const [linkOpen, setLinkOpen] = useState(false)
  const [imageOpen, setImageOpen] = useState(false)

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      link: e.isActive('link'),
      inTable: e.isActive('table'),
      inFigure: e.isActive('figure'),
      block: blockValueOf(e),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  })

  const setBlock = (value: BlockValue) => {
    const chain = editor.chain().focus()
    if (value === 'paragraph') chain.setParagraph().run()
    else if (value === 'h1') chain.toggleHeading({ level: 1 }).run()
    else if (value === 'h2') chain.toggleHeading({ level: 2 }).run()
    else if (value === 'h3') chain.toggleHeading({ level: 3 }).run()
    else if (value === 'bullets') chain.toggleBulletList().run()
    else if (value === 'numbers') chain.toggleOrderedList().run()
    else chain.toggleBlockquote().run()
  }

  return (
    <div
      className='flex flex-wrap items-center gap-1 border-b bg-card/60 px-2 py-1.5'
      role='toolbar'
      aria-label={t('editor.title')}
      data-testid='studio-toolbar'
    >
      <ToolButton label={tt('st.toolbar.undo')} disabled={!state.canUndo} onClick={() => editor.chain().focus().undo().run()} testId='studio-undo'>
        <Undo2 className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.redo')} disabled={!state.canRedo} onClick={() => editor.chain().focus().redo().run()} testId='studio-redo'>
        <Redo2 className='size-4' />
      </ToolButton>
      <Separator orientation='vertical' className='mx-1 h-6' />
      <Select value={state.block} onValueChange={(v) => setBlock(v as BlockValue)}>
        <SelectTrigger size='sm' className='h-8 w-32 text-xs' aria-label={tt('st.toolbar.block')} data-testid='studio-block'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='paragraph'>{tt('st.toolbar.paragraph')}</SelectItem>
          <SelectItem value='h1'>{tt('st.toolbar.heading', { n: 1 })}</SelectItem>
          <SelectItem value='h2'>{tt('st.toolbar.heading', { n: 2 })}</SelectItem>
          <SelectItem value='h3'>{tt('st.toolbar.heading', { n: 3 })}</SelectItem>
          <SelectItem value='bullets'>{tt('st.toolbar.bullets')}</SelectItem>
          <SelectItem value='numbers'>{tt('st.toolbar.numbers')}</SelectItem>
          <SelectItem value='quote'>{tt('st.toolbar.quote')}</SelectItem>
        </SelectContent>
      </Select>
      <Separator orientation='vertical' className='mx-1 h-6' />
      <ToolButton label={tt('st.toolbar.bold')} active={state.bold} onClick={() => editor.chain().focus().toggleBold().run()} testId='studio-bold'>
        <Bold className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.italic')} active={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.underline')} active={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
        <UnderlineIcon className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.strike')} active={state.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough className='size-4' />
      </ToolButton>
      <Separator orientation='vertical' className='mx-1 h-6' />
      <ToolButton label={tt('st.toolbar.bullets')} active={state.block === 'bullets'} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.numbers')} active={state.block === 'numbers'} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered className='size-4' />
      </ToolButton>
      <ToolButton label={tt('st.toolbar.quote')} active={state.block === 'quote'} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote className='size-4' />
      </ToolButton>
      <Separator orientation='vertical' className='mx-1 h-6' />
      <ToolButton label={tt('st.toolbar.link')} active={state.link} onClick={() => setLinkOpen(true)} testId='studio-link'>
        <Link2 className='size-4' />
      </ToolButton>
      {state.link ? (
        <ToolButton label={tt('st.toolbar.linkRemove')} onClick={() => editor.chain().focus().unsetLink().run()}>
          <Unlink className='size-4' />
        </ToolButton>
      ) : null}
      <ToolButton label={tt('st.toolbar.image')} onClick={() => setImageOpen(true)} testId='studio-image'>
        <ImageIcon className='size-4' />
      </ToolButton>
      <ToolButton
        label={tt('st.toolbar.table')}
        onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        testId='studio-table'
      >
        <TableIcon className='size-4' />
      </ToolButton>
      {state.inTable ? (
        <>
          <ToolButton label={tt('st.toolbar.tableAddRow')} onClick={() => editor.chain().focus().addRowAfter().run()}>
            <Rows3 className='size-4' />
          </ToolButton>
          <ToolButton label={tt('st.toolbar.tableAddColumn')} onClick={() => editor.chain().focus().addColumnAfter().run()}>
            <Rows3 className='size-4 rotate-90' />
          </ToolButton>
          <ToolButton label={tt('st.toolbar.tableDeleteRow')} onClick={() => editor.chain().focus().deleteRow().run()}>
            <Rows3 className='size-4 opacity-60' />
          </ToolButton>
          <ToolButton label={tt('st.toolbar.tableDelete')} onClick={() => editor.chain().focus().deleteTable().run()}>
            <Trash2 className='size-4' />
          </ToolButton>
        </>
      ) : null}
      <div className='ms-auto flex items-center gap-2 ps-2'>
        <span className='text-[11px] tabular-nums text-muted-foreground' data-testid='studio-counts'>
          {tt('st.words', { n: editor.storage.characterCount?.words?.() ?? 0 })} ·{' '}
          {tt('st.characters', { n: editor.storage.characterCount?.characters?.() ?? 0 })}
        </span>
      </div>

      <LinkDialog editor={editor} open={linkOpen} onOpenChange={setLinkOpen} />
      <ImageDialog editor={editor} open={imageOpen} onOpenChange={setImageOpen} />
    </div>
  )
}

function LinkDialog({ editor, open, onOpenChange }: { editor: Editor; open: boolean; onOpenChange: (v: boolean) => void }) {
  const tt = useStudioT()
  const [href, setHref] = useState('')
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    if (!open) return
    setHref(String(editor.getAttributes('link').href || ''))
    setInvalid(false)
  }, [open, editor])

  const apply = () => {
    const value = href.trim()
    if (!/^(https?:\/\/|mailto:|\/|#|\.\.?\/)/i.test(value)) {
      setInvalid(true)
      return
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: value }).run()
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{tt('st.toolbar.link')}</DialogTitle>
          <DialogDescription>{tt('st.toolbar.linkRequired')}</DialogDescription>
        </DialogHeader>
        <div className='grid gap-2'>
          <Label htmlFor='studio-link-url'>{tt('st.toolbar.linkUrl')}</Label>
          <Input
            id='studio-link-url'
            dir='ltr'
            value={href}
            onChange={(e) => setHref(e.target.value)}
            placeholder='https://…'
            data-testid='studio-link-input'
            aria-invalid={invalid}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                apply()
              }
            }}
          />
          {invalid ? <p className='text-xs text-status-bad'>{tt('st.toolbar.linkRequired')}</p> : null}
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {tt('st.image.cancel')}
          </Button>
          {editor.isActive('link') ? (
            <Button
              variant='outline'
              onClick={() => {
                editor.chain().focus().unsetLink().run()
                onOpenChange(false)
              }}
            >
              {tt('st.toolbar.linkRemove')}
            </Button>
          ) : null}
          <Button onClick={apply} data-testid='studio-link-apply'>
            {tt('st.toolbar.linkApply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImageDialog({ editor, open, onOpenChange }: { editor: Editor; open: boolean; onOpenChange: (v: boolean) => void }) {
  const tt = useStudioT()
  const [src, setSrc] = useState('')
  const [alt, setAlt] = useState('')
  const [caption, setCaption] = useState('')
  const [align, setAlign] = useState<FigureAlign>('center')
  const [invalid, setInvalid] = useState(false)
  const { dir } = useI18n()

  useEffect(() => {
    if (!open) return
    const attrs = editor.getAttributes('image')
    setSrc(String(attrs.src || ''))
    setAlt(String(attrs.alt || ''))
    setCaption('')
    setAlign('center')
    setInvalid(false)
  }, [open, editor])

  const insert = () => {
    const value = src.trim()
    if (!value) {
      setInvalid(true)
      return
    }
    editor.chain().focus().setFigure({ src: value, alt: alt.trim(), caption: caption.trim(), align }).run()
    onOpenChange(false)
  }

  const optimizeSearch = src.trim()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg' data-testid='studio-image-dialog'>
        <DialogHeader>
          <DialogTitle>{tt('st.image.title')}</DialogTitle>
          <DialogDescription>{tt('st.image.optimizeHint')}</DialogDescription>
        </DialogHeader>
        <div className='grid gap-3'>
          <div className='grid gap-1.5'>
            <Label htmlFor='studio-image-src'>{tt('st.image.src')}</Label>
            <Input
              id='studio-image-src'
              dir='ltr'
              value={src}
              onChange={(e) => setSrc(e.target.value)}
              placeholder='/images/photo.webp'
              aria-invalid={invalid}
              data-testid='studio-image-src'
            />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='studio-image-alt'>{tt('st.image.alt')}</Label>
            <Input
              id='studio-image-alt'
              value={alt}
              onChange={(e) => setAlt(e.target.value)}
              data-testid='studio-image-alt'
            />
            <p className='text-[11px] text-muted-foreground'>{tt('st.image.altHint')}</p>
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='studio-image-caption'>{tt('st.image.caption')}</Label>
            <Textarea
              id='studio-image-caption'
              rows={2}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              data-testid='studio-image-caption'
            />
          </div>
          <div className='grid gap-1.5'>
            <Label>{tt('st.image.align')}</Label>
            <div className='flex gap-1' role='group' aria-label={tt('st.image.align')}>
              {(
                [
                  ['start', AlignLeft, tt('st.image.alignStart')],
                  ['center', AlignCenter, tt('st.image.alignCenter')],
                  ['end', AlignEndHorizontal, tt('st.image.alignEnd')],
                ] as const
              ).map(([value, Icon, label]) => (
                <Button
                  key={value}
                  type='button'
                  size='sm'
                  variant={align === value ? 'secondary' : 'outline'}
                  aria-pressed={align === value}
                  onClick={() => setAlign(value)}
                >
                  <Icon className='size-4' />
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter className='flex-wrap items-center gap-2 sm:justify-between'>
          {optimizeSearch ? (
            <RouterLink
              to='/images'
              className='inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline'
              data-testid='studio-optimize-image'
            >
              {tt('st.image.optimize')}
            </RouterLink>
          ) : (
            <span />
          )}
          <div className='flex gap-2'>
            <Button variant='outline' onClick={() => onOpenChange(false)}>
              {tt('st.image.cancel')}
            </Button>
            <Button onClick={insert} data-testid='studio-image-insert'>
              {tt('st.image.insert')}
            </Button>
          </div>
        </DialogFooter>
        <p className='text-[11px] text-muted-foreground' dir={dir}>
          {tt('st.image.optimizeHint')}
        </p>
      </DialogContent>
    </Dialog>
  )
}

/** Alt, alignment and the Image Studio deep link for the figure under the caret. */
export function SelectedImagePanel({ editor }: { editor: Editor }) {
  const tt = useStudioT()
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const figure = e.getAttributes('figure')
      const image = e.getAttributes('image')
      return {
        inFigure: e.isActive('figure'),
        align: String(figure.align || 'center') as FigureAlign,
        src: String(image.src || ''),
        alt: String(image.alt || ''),
      }
    },
  })

  if (!state.inFigure) return null

  const setAlign = (align: FigureAlign) => editor.chain().focus().updateAttributes('figure', { align }).run()
  const setAlt = (alt: string) => editor.chain().focus().updateAttributes('image', { alt }).run()

  return (
    <div
      className='flex flex-wrap items-end gap-2 border-b bg-muted/40 px-2 py-1.5'
      data-testid='studio-image-panel'
      aria-label={tt('st.image.selected')}
    >
      <div className='grid min-w-48 flex-1 gap-1'>
        <Label htmlFor='studio-selected-alt' className='text-[11px]'>
          {tt('st.image.alt')}
        </Label>
        <Input
          id='studio-selected-alt'
          className='h-8 text-xs'
          value={state.alt}
          onChange={(e) => setAlt(e.target.value)}
          data-testid='studio-selected-alt'
        />
      </div>
      <div className='flex gap-1' role='group' aria-label={tt('st.image.align')}>
        {(
          [
            ['start', AlignLeft, tt('st.image.alignStart')],
            ['center', AlignCenter, tt('st.image.alignCenter')],
            ['end', AlignEndHorizontal, tt('st.image.alignEnd')],
          ] as const
        ).map(([value, Icon, label]) => (
          <Button
            key={value}
            type='button'
            size='sm'
            variant={state.align === value ? 'secondary' : 'outline'}
            aria-pressed={state.align === value}
            aria-label={label}
            title={label}
            onClick={() => setAlign(value)}
          >
            <Icon className='size-4' />
          </Button>
        ))}
      </div>
      <RouterLink
        to='/images'
        className={cn('inline-flex items-center gap-1 pb-1.5 text-xs text-primary underline-offset-4 hover:underline')}
        data-testid='studio-optimize-image'
      >
        {tt('st.image.optimize')}
      </RouterLink>
    </div>
  )
}

export function StudioEditor({ editor, highlight }: { editor: Editor; highlight?: boolean }) {
  const tt = useStudioT()
  const { t } = useI18n()
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <StudioToolbar editor={editor} />
      <SelectedImagePanel editor={editor} />
      <div
        className={cn(
          'min-h-0 flex-1 overflow-y-auto bg-background transition-shadow',
          highlight && 'ring-2 ring-inset ring-status-warning'
        )}
        data-testid='studio-document'
        data-highlight={highlight ? 'on' : undefined}
        aria-label={t('nav.editor')}
      >
        <div className='mx-auto w-full max-w-[860px] px-4 py-6 sm:px-8 sm:py-10'>
          <EditorContent editor={editor} />
          {editor.isEmpty ? <p className='text-xs text-muted-foreground'>{tt('st.draft.empty')}</p> : null}
        </div>
      </div>
    </div>
  )
}

/** Exported for the screen: it needs the same emptiness test after an apply. */
export function isEmpty(editor: Editor | null): boolean {
  if (!editor) return true
  return editor.isEmpty
}
