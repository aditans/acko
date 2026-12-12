import { useEffect, useState } from 'react'

/** A file the customer has picked but not sent yet — the actual image preview
 *  when it is one, a document tile otherwise, with a remove button. */
export function PickedFilePreview({ file, onRemove }: { file: File; onRemove?: () => void }) {
  const isImage = file.type.startsWith('image/')
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!isImage) return
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file, isImage])

  return (
    <li className="w-20">
      {isImage && url ? (
        <img src={url} alt={file.name} className="h-16 w-20 rounded-lg border border-slate-200 object-cover" />
      ) : (
        <div className="flex h-16 w-20 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-center text-[11px] text-slate-500">
          📄 {file.type === 'application/pdf' ? 'PDF' : 'File'}
        </div>
      )}
      <div className="mt-1 flex items-center justify-between gap-1">
        <span className="w-14 truncate text-[11px] text-slate-500" title={file.name}>
          {file.name}
        </span>
        {onRemove && (
          <button type="button" onClick={onRemove} aria-label={`Remove ${file.name}`} className="text-slate-400 transition hover:text-rose-600">
            ✕
          </button>
        )}
      </div>
    </li>
  )
}
