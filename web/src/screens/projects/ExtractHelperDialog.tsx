import { DialogPreview } from './DialogPreview'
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
    <Modal open={open} onClose={onClose} title={t('projects.extract.title')} width={760}
      footer={<>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => { onExtract(cleanFile, cleanFn); onClose() }}>
          {t('projects.extract.apply')}
        </Button>
      </>}>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('projects.extract.fnName')}>
            <Input mono value={fnName} onChange={e => setFnName(e.target.value)} />
          </Field>
          <Field label={t('projects.extract.filePath')}>
            <Input mono value={filePath} onChange={e => setFilePath(e.target.value)} />
          </Field>
        </div>
        <DialogPreview title={t('projects.extract.previewHelper', { file: cleanFile })}>{previewHelper}</DialogPreview>
        <DialogPreview title={t('projects.extract.previewImport')}>{previewCall}</DialogPreview>
      </div>
    </Modal>
  )
}
