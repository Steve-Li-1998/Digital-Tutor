import { useEffect, useState } from 'react'
import type React from 'react'
import type { ImageAttachment } from '../../../shared/types'
import { dataUrl, imageFiles, toAttachment } from '../images'
import { Icon } from './Icon'
import { t } from '../i18n'

/**
 * A row of image thumbnails. With `onRemove` each one gets an "x" (before
 * sending, or while editing a question); clicking a thumbnail shows it large.
 */
export function ImageStrip({ images, onRemove }: { images: ImageAttachment[]; onRemove?: (index: number) => void }) {
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    if (open === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (images.length === 0) return null
  return (
    <div className="image-strip">
      {images.map((image, i) => (
        <span className="thumbnail" key={i}>
          <button className="thumbnail-open" onClick={() => setOpen(i)} aria-label={t('查看图片 {n}', { n: i + 1 })}>
            <img src={dataUrl(image)} alt="" />
          </button>
          {onRemove && (
            <button className="thumbnail-remove" onClick={() => onRemove(i)} aria-label={t('移除图片 {n}', { n: i + 1 })} title={t('移除图片')}>
              <Icon name="x" size={12} />
            </button>
          )}
        </span>
      ))}
      {open !== null && images[open] && (
        <div className="lightbox" role="dialog" aria-label={t('图片')} onClick={() => setOpen(null)}>
          <img src={dataUrl(images[open])} alt="" />
        </div>
      )}
    </div>
  )
}

/**
 * Images attached to a question being written or edited: paste or drop adds
 * them, and each can be removed again before sending.
 */
export function useAttachments(initial: ImageAttachment[] = []) {
  const [images, setImages] = useState<ImageAttachment[]>(initial)
  const add = async (files: File[]): Promise<void> => {
    const added = await Promise.all(files.map(toAttachment))
    setImages((current) => [...current, ...added].slice(0, 10))
  }
  return {
    images,
    setImages,
    remove: (index: number): void => setImages((current) => current.filter((_, i) => i !== index)),
    onPaste: (event: React.ClipboardEvent): void => {
      const files = imageFiles(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void add(files)
    },
    onDrop: (event: React.DragEvent): void => {
      const files = imageFiles(event.dataTransfer)
      if (files.length === 0) return
      event.preventDefault()
      void add(files)
    },
    onDragOver: (event: React.DragEvent): void => {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault()
    },
  }
}
