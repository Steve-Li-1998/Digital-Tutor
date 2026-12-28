import type { LessonSettings, SettingsView, SpeechService } from '../../../shared/types'
import { t } from '../i18n'
import { withParts } from './withParts'
import { KeyInput } from './KeyInput'
import { Select } from './Select'

/** The names the services go by. */
const SERVICE_NAMES: Record<SpeechService, string> = { aliyun: '阿里云百炼', volcengine: '火山引擎（豆包语音）' }

type Keys = Partial<Record<SpeechService, string | null>>

/** A size in tokens, as the reader types it. Empty: not set. */
function TokensField({ label, value, onChange, note }: { label: string; value: number | null; onChange: (value: number | null) => void; note: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        min={1000}
        step={1000}
        value={value ?? ''}
        placeholder={t('必填，例如 120000')}
        onChange={(e) => onChange(e.target.value.trim() === '' ? null : Math.max(0, Math.round(Number(e.target.value) || 0)))}
      />
      <small className="muted">{note}</small>
    </label>
  )
}

function TextField({ label, value, onChange, placeholder, note }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; note?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="text" value={value} placeholder={placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      {note && <small className="muted">{note}</small>}
    </label>
  )
}

/** The part of the settings a spoken lesson goes by: who speaks and listens, the prompt, and when a lesson is condensed. */
export function LessonSettingsSection({ view, lesson, onLesson, keys, onKeys }: {
  view: SettingsView
  lesson: LessonSettings
  onLesson: (lesson: LessonSettings) => void
  keys: Keys
  onKeys: (keys: Keys) => void
}) {
  const options = (Object.keys(SERVICE_NAMES) as SpeechService[]).map((service) => ({ value: service, label: t(SERVICE_NAMES[service]) }))
  const used = [...new Set([lesson.speak, lesson.listen])]
  const keyField = (service: SpeechService) => {
    const typed = keys[service]
    const saved = view.speechKeys[service] && typed !== null
    return (
      <>
        <label className="field">
          <span>{t('{service} 的 API Key', { service: t(SERVICE_NAMES[service]) })}</span>
          <KeyInput
            key={`speech-${service}:${view.revision}`}
            typed={typed ?? undefined}
            saved={Boolean(saved)}
            stored={() => window.tutor.revealKey({ speech: service })}
            onChange={(value) => {
              const next = { ...keys }
              if (value === undefined) delete next[service]
              else next[service] = value
              onKeys(next)
            }}
            placeholder={saved ? t('已保存，留空则不修改') : typed === null ? t('保存后将清除已保存的密钥') : t('只保存在系统的凭据管理器里')}
          />
        </label>
        {saved && (
          <div className="profile-actions">
            <button className="link" onClick={() => onKeys({ ...keys, [service]: null })}>
              {t('清除已保存的密钥')}
            </button>
          </div>
        )}
      </>
    )
  }
  return (
    <section className="settings-section">
      <h2>{t('语音课堂')}</h2>
      <p className="muted">
        {t('上课时由正在使用的那组配置和模型主讲，它写的话交给语音服务读出来；你说的话由语音服务转成文字再交给模型。语音服务按用量另外计费。')}
      </p>
      <div className="field-row">
        <label className="field">
          <span>{t('朗读用的服务')}</span>
          <Select value={lesson.speak} onChange={(value) => onLesson({ ...lesson, speak: value as SpeechService })} options={options} aria-label={t('朗读用的服务')} />
        </label>
        <label className="field">
          <span>{t('听写用的服务')}</span>
          <Select value={lesson.listen} onChange={(value) => onLesson({ ...lesson, listen: value as SpeechService })} options={options} aria-label={t('听写用的服务')} />
        </label>
      </div>
      {used.includes('aliyun') && (
        <>
          {keyField('aliyun')}
          <TextField
            label={t('阿里云的服务地址（可不填）')}
            value={lesson.aliyun.url}
            placeholder="wss://dashscope.aliyuncs.com/api-ws/v1/inference"
            onChange={(url) => onLesson({ ...lesson, aliyun: { ...lesson.aliyun, url } })}
            note={t('不填就用通用地址。按业务空间区分地址的账号，填控制台给出的那个 wss:// 地址。')}
          />
          {lesson.speak === 'aliyun' && (
            <div className="field-row">
              <TextField label={t('朗读模型')} value={lesson.aliyun.speakModel} onChange={(speakModel) => onLesson({ ...lesson, aliyun: { ...lesson.aliyun, speakModel } })} />
              <TextField label={t('音色')} value={lesson.aliyun.voice} onChange={(voice) => onLesson({ ...lesson, aliyun: { ...lesson.aliyun, voice } })} note={t('音色要属于所选的朗读模型。')} />
            </div>
          )}
          {lesson.listen === 'aliyun' && (
            <TextField label={t('听写模型')} value={lesson.aliyun.listenModel} onChange={(listenModel) => onLesson({ ...lesson, aliyun: { ...lesson.aliyun, listenModel } })} />
          )}
        </>
      )}
      {used.includes('volcengine') && (
        <>
          {keyField('volcengine')}
          <TextField
            label={t('火山引擎的 App ID（新版控制台不用填）')}
            value={lesson.volcengine.appId}
            onChange={(appId) => onLesson({ ...lesson, volcengine: { ...lesson.volcengine, appId } })}
            note={t('旧版控制台的账号填 App ID，上面的 API Key 一栏填 Access Token。')}
          />
          {lesson.speak === 'volcengine' && (
            <div className="field-row">
              <TextField label={t('朗读的资源 ID')} value={lesson.volcengine.speakResource} onChange={(speakResource) => onLesson({ ...lesson, volcengine: { ...lesson.volcengine, speakResource } })} />
              <TextField label={t('音色')} value={lesson.volcengine.voice} onChange={(voice) => onLesson({ ...lesson, volcengine: { ...lesson.volcengine, voice } })} note={t('音色要属于所选的资源。')} />
            </div>
          )}
          {lesson.listen === 'volcengine' && (
            <TextField label={t('听写的资源 ID')} value={lesson.volcengine.listenResource} onChange={(listenResource) => onLesson({ ...lesson, volcengine: { ...lesson.volcengine, listenResource } })} />
          )}
        </>
      )}
      <div className="field-row">
        <TokensField
          label={t('上课中压缩的阈值（token）')}
          value={lesson.digestDuring}
          onChange={(digestDuring) => onLesson({ ...lesson, digestDuring })}
          note={t('一堂课的对话超过这个长度，就让模型写一份压缩稿，之后从压缩稿接着讲。')}
        />
        <TokensField
          label={t('空闲和下课时压缩的阈值（token）')}
          value={lesson.digestAtRest}
          onChange={(digestAtRest) => onLesson({ ...lesson, digestAtRest })}
          note={t('下课时，或缓存快到期而没人说话时，超过这个长度就压缩。')}
        />
      </div>
      <p className="muted">
        {t('两个阈值对所有模型通用，都要填了才能上课。应用不知道各个模型能装下多少，可以参考：上课中的填模型上下文窗口的一半左右，空闲和下课时的填三分之一左右。')}
      </p>
      <div className="field">
        <div className="field-head">
          <label htmlFor="lesson-prompt">{t('课堂提示词')}</label>
          <button className="link" onClick={() => onLesson({ ...lesson, prompt: view.defaults.lessonPrompt })}>
            {t('恢复默认')}
          </button>
        </div>
        <textarea id="lesson-prompt" rows={10} value={lesson.prompt} onChange={(e) => onLesson({ ...lesson, prompt: e.target.value })} />
        <small className="muted">
          {withParts(t('{language} 会换成讲解语言的名字。修改从下一次请求起生效。'), { language: <code>{'{language}'}</code> })}
        </small>
      </div>
    </section>
  )
}
