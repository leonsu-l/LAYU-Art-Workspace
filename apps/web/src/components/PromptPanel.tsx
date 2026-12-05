import { useRef } from 'react'
import type { ProviderType } from '@nanobanana/shared/types/generation'
import type {
  DraftReferenceImage,
  GalleryDraftReferenceImage,
  ReferenceImageLimits,
  UploadDraftReferenceImage,
} from '../utils/referenceImages'
import { ReferenceImageUpload } from './ReferenceImageUpload'
import { RippleButton } from '../studio/Ripple'
import { promptIdeas } from '../utils/promptIdeas'
import styles from '../studio/Workbench.module.css'
import wtStyles from './Worktree.module.css'

interface PromptPanelProps {
  provider: ProviderType
  prompt: string
  isSubmitting: boolean
  canGenerate: boolean
  onPromptChange: (value: string) => void
  onGenerate: () => void
  orderedRefs: DraftReferenceImage[]
  referenceLimits: ReferenceImageLimits
  referenceImageError: string | null
  autoUsePrevious: boolean
  wasAutoManuallyRemoved: boolean
  onToggleAutoUsePrevious: (next: boolean) => void
  onRestoreAutoPrevious: () => void
  onAddUploads: (uploads: UploadDraftReferenceImage[]) => void
  onAddGalleryRefs: (refs: GalleryDraftReferenceImage[]) => void
  onRemoveRef: (item: DraftReferenceImage) => void
  onMoveRef: (index: number, delta: -1 | 1) => void
  onReadingImagesChange: (loading: boolean) => void
}

export function PromptPanel({
  provider,
  prompt,
  isSubmitting,
  canGenerate,
  onPromptChange,
  onGenerate,
  orderedRefs,
  referenceLimits,
  referenceImageError,
  autoUsePrevious,
  wasAutoManuallyRemoved,
  onToggleAutoUsePrevious,
  onRestoreAutoPrevious,
  onAddUploads,
  onAddGalleryRefs,
  onRemoveRef,
  onMoveRef,
  onReadingImagesChange,
}: PromptPanelProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  return (
    <section className={styles.promptCard} aria-label="提示词与参考图">
      <div className={styles.fieldHead}>
        <label className={styles.fieldTitle} htmlFor="image-prompt">
          画面描述
        </label>
        <span id="prompt-count" className={styles.fieldMeta}>
          {prompt.trim().length} / 4000
        </span>
      </div>
      <textarea
        ref={input}
        id="image-prompt"
        className={`${styles.promptTextarea} ${wtStyles.promptTextareaCompact}`}
        rows={3}
        maxLength={4000}
        aria-describedby="prompt-count"
        value={prompt}
        placeholder="描述主体、光线、材质与构图…"
        onChange={(e) => onPromptChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (canGenerate) onGenerate()
          }
        }}
      />
      <div className={styles.presetMiniRow}>
        {promptIdeas.slice(0, 3).map((p) => (
          <RippleButton
            key={p.label}
            type="button"
            className={styles.presetChip}
            disabled={isSubmitting}
            onClick={() => {
              onPromptChange(p.prompt)
              input.current?.focus()
            }}
          >
            {p.label}
          </RippleButton>
        ))}
      </div>
      <ReferenceImageUpload
        provider={provider}
        orderedRefs={orderedRefs}
        limits={referenceLimits}
        selectionError={referenceImageError}
        disabled={isSubmitting}
        autoUsePrevious={autoUsePrevious}
        wasAutoManuallyRemoved={wasAutoManuallyRemoved}
        onToggleAutoUsePrevious={onToggleAutoUsePrevious}
        onRestoreAutoPrevious={onRestoreAutoPrevious}
        onAddUploads={onAddUploads}
        onAddGalleryRefs={onAddGalleryRefs}
        onRemoveRef={onRemoveRef}
        onMoveRef={onMoveRef}
        onLoadingChange={onReadingImagesChange}
      />
    </section>
  )
}
