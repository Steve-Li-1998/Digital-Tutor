import type { ImageAttachment } from '../../shared/types'

const LONG_EDGE = 1568

/** Image files among pasted or dropped data. */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const files: File[] = []
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return files
}

/** Reads an image file as JPEG, scaled down so its long edge is at most 1568 pixels. */
export async function toAttachment(file: File): Promise<ImageAttachment> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  // JPEG has no transparency: put transparent screenshots on white, not black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const url = canvas.toDataURL('image/jpeg', 0.9)
  return { mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) }
}

export function dataUrl(image: ImageAttachment): string {
  return `data:${image.mediaType};base64,${image.data}`
}

export function sameImages(a: ImageAttachment[], b: ImageAttachment[]): boolean {
  return a.length === b.length && a.every((image, i) => image.data === b[i].data)
}
