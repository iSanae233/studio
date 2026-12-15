import { useState } from 'react'
import { Button, Field, Input, Modal } from '@/components/ui'
import { t } from '@/i18n'

export function ExtractHelperDialog({
  open,
  selectedCode,
  onClose,
  onExtract,
}: {
  open: boolean
  selectedCode: string
  onClose: () => void
  onExtract: (filePath: string, fnName: string) => void
}) {
  const [fnName, setFnName] = useState('helperStep')
  const [filePath, setFilePath] = useState('lib/helpers.ts')
  const cleanFn = fnName.replace(/[^A-Za-z0-9_$]/g, '') || 'helperStep'
  const cleanFile = filePath.trim() || 'lib/helpers.ts'
  const importPath = './' + cleanFile.replace(/\.ts$/i, '')

  const previewHelper = `// af-prelude-version: 2\nexport function ${cleanFn}(): void {\n  ${selectedCode.trim() || '// ...'}\n}\n`
  const previewCall = `import { ${cleanFn} } from '${importPath}'\n// ... ${cleanFn}()`

  return (
    <Modal open={open} onClose={onClose} title={t('projects.extract.title')} width={520}>
      <div className="space-y-3 text-xs">
        <Field label={t('projects.extract.fnName')}>
          <Input value={fnName} onChange={(e) => setFnName(e.target.value)} />
        </Field>
        <Field label={t('projects.extract.filePath')}>
          <Input value={filePath} onChange={(e) => setFilePath(e.target.value)} />
        </Field>
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-faint">{t('projects.extract.previewHelper', { file: cleanFile })}</div>
          <pre className="max-h-32 overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-text">{previewHelper}</pre>
        </div>
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-faint">{t('projects.extract.previewImport')}</div>
          <pre className="overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-muted">{previewCall}</pre>
        </div>
        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onExtract(cleanFile, cleanFn)
              onClose()
            }}
          >
            {t('projects.extract.apply')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
