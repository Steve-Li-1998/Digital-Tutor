import { useRef, useState } from 'react'
import { SPEECH_DEFAULTS, type LessonSettings, type SettingsView, type SpeechAccount, type SpeechService } from '../../../shared/types'
import { t } from '../i18n'
import { followDrag, moved } from '../order'
import { withParts } from './withParts'
import { Icon } from './Icon'
import { KeyInput } from './KeyInput'
import { Select } from './Select'

/** The names the services go by. */
const SERVICE_NAMES: Record<SpeechService, string> = { aliyun: '阿里云百炼', volcengine: '火山引擎（豆包语音）', elevenlabs: 'ElevenLabs', azure: 'Azure 语音', minimax: 'MiniMax' }

/** What the fields that differ from service to service are called, and what is said under them. Null: the service has no such thing. */
const SPEAK_MODEL: Record<SpeechService, string | null> = { aliyun: '朗读模型', volcengine: '朗读的资源 ID', elevenlabs: '朗读模型', azure: null, minimax: '朗读模型' }
const VOICE_NOTE: Record<SpeechService, string> = {
  aliyun: '音色要属于所选的朗读模型。',
  volcengine: '音色要属于所选的资源。',
  elevenlabs: '填音色的 ID（Voice ID），不是它的名字。',
  azure: '填音色的名字，例如 zh-CN-XiaoxiaoMultilingualNeural。',
  minimax: '填音色的 ID（voice_id）。',
}
const LISTEN_MODEL: Record<SpeechService, string> = { aliyun: '听写模型', volcengine: '听写的资源 ID', elevenlabs: '听写模型', azure: '听写的语言', minimax: '听写模型' }
const LISTEN_NOTE: Partial<Record<SpeechService, string>> = {
  azure: '例如 zh-CN。可以填几种，用逗号隔开，最多四种，由服务判断说的是哪一种。',
  minimax: 'MiniMax 要等你说完一段才识别，说话的过程中不显示文字。',
}

/** The requests a minute the limit of an account starts at when it is turned on. */
const DEFAULT_LIMIT = 20

/** What was typed as the key of an account, by its id. Null: the saved key is to be cleared. */
type Keys = Record<string, string | null | undefined>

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

/**
 * The part of the settings a spoken lesson goes by: the accounts with speech services and their keys, which of
 * them speaks and which listens, the prompt, and when a lesson is condensed.
 */
export function LessonSettingsSection({ view, lesson, onLesson, keys, onKeys }: {
  view: SettingsView
  lesson: LessonSettings
  onLesson: (lesson: LessonSettings) => void
  keys: Keys
  onKeys: (keys: Keys) => void
}) {
  const { accounts } = lesson
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // What a drag goes by is the lesson as it is at each move, not as it was when the row was pressed.
  const latest = useRef({ lesson, onLesson })
  latest.current = { lesson, onLesson }
  const reorder = (id: string, index: number): void => {
    const { lesson: now, onLesson: tell } = latest.current
    const next = moved(now.accounts, id, index)
    if (next !== now.accounts) tell({ ...now, accounts: next })
  }
  const selected = accounts.find((a) => a.id === selectedId) ?? accounts.find((a) => a.id === lesson.speak.account) ?? accounts[0]
  const serviceOf = (id: string): SpeechService | undefined => accounts.find((a) => a.id === id)?.service
  /** What speaks and listens once the accounts are `next`: an account that is gone, or is of another service now, takes its model with it. */
  const fitted = (next: SpeechAccount[]): Pick<LessonSettings, 'accounts' | 'speak' | 'listen'> => {
    const of = (id: string): SpeechAccount | undefined => next.find((a) => a.id === id) ?? next[0]
    const speaker = of(lesson.speak.account)
    const listener = of(lesson.listen.account)
    const same = (account: SpeechAccount, id: string): boolean => account.id === id && account.service === serviceOf(id)
    return {
      accounts: next,
      speak: !speaker ? { account: '', model: '', voice: '' } : same(speaker, lesson.speak.account) ? lesson.speak : { account: speaker.id, model: SPEECH_DEFAULTS[speaker.service].speak, voice: SPEECH_DEFAULTS[speaker.service].voice },
      listen: !listener ? { account: '', model: '' } : same(listener, lesson.listen.account) ? lesson.listen : { account: listener.id, model: SPEECH_DEFAULTS[listener.service].listen },
    }
  }
  const patch = (change: Partial<SpeechAccount>): void => {
    if (selected) onLesson({ ...lesson, ...fitted(accounts.map((a) => (a.id === selected.id ? { ...a, ...change } : a))) })
  }
  const add = (): void => {
    const id = crypto.randomUUID()
    onLesson({ ...lesson, ...fitted([...accounts, { id, name: t('配置 {n}', { n: accounts.length + 1 }), service: 'aliyun', url: '', appId: '', region: '' }]) })
    setSelectedId(id)
  }
  const remove = (): void => {
    if (!selected) return
    const { [selected.id]: _typed, ...rest } = keys
    onKeys(rest)
    onLesson({ ...lesson, ...fitted(accounts.filter((a) => a.id !== selected.id)) })
    setSelectedId(null)
  }
  const options = accounts.map((a) => ({ value: a.id, label: a.name || t('未命名') }))
  const typed = selected ? keys[selected.id] : undefined
  // A key saved for an account of another service is none of this one's, and goes when this is saved.
  const saved = Boolean(selected && view.speechKeys[selected.id] && typed !== null && view.lesson.accounts.find((a) => a.id === selected.id)?.service === selected.service)
  const speaks = serviceOf(lesson.speak.account)
  const listens = serviceOf(lesson.listen.account)
  return (
    <section className="settings-section">
      <h2>{t('语音课堂')}</h2>
      <p className="muted">
        {t('上课时由正在使用的那组配置和模型主讲，它写的话交给语音服务读出来；你说的话由语音服务转成文字再交给模型。语音服务按用量另外计费。')}
      </p>
      <p className="muted">{t('语音服务的账号可以保存多组，朗读和听写各用其中一组。')}</p>
      <div className="profiles">
        <div className={draggedId ? 'profile-list dragging' : 'profile-list'} ref={listRef}>
          {accounts.map((a, index) => (
            <button
              key={a.id}
              data-id={a.id}
              className={`profile-item${a.id === selected?.id ? ' on' : ''}${a.id === draggedId ? ' dragged' : ''}`}
              title={accounts.length > 1 ? t('拖动调整顺序（或按 Alt+↑/↓）') : undefined}
              onClick={() => setSelectedId(a.id)}
              onPointerDown={(e) =>
                followDrag(e, a.id, () => listRef.current, {
                  start: () => {
                    setDraggedId(a.id)
                    setSelectedId(a.id)
                  },
                  place: (place) => reorder(a.id, place),
                  stop: () => setDraggedId(null),
                })
              }
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                e.preventDefault()
                reorder(a.id, index + (e.key === 'ArrowUp' ? -1 : 1))
              }}
            >
              <span className="profile-name">{a.name || t('未命名')}</span>
              {a.id === lesson.speak.account && <span className="badge">{t('朗读')}</span>}
              {a.id === lesson.listen.account && <span className="badge">{t('听写')}</span>}
            </button>
          ))}
          <button className="profile-add" onClick={add}>
            <Icon name="plus" size={14} />
            {t('添加配置')}
          </button>
        </div>

        <div className="profile-form">
          {!selected ? (
            <p className="muted">{t('还没有语音服务的配置。添加一组并填上密钥，才能上课。')}</p>
          ) : (
            <>
              <label className="field">
                <span>{t('名称')}</span>
                <input value={selected.name} onChange={(e) => patch({ name: e.target.value })} />
              </label>
              <label className="field">
                <span>{t('语音服务')}</span>
                <Select
                  value={selected.service}
                  onChange={(value) => patch({ service: value as SpeechService, url: '', appId: '', region: '', limit: undefined })}
                  options={(Object.keys(SERVICE_NAMES) as SpeechService[]).map((service) => ({ value: service, label: t(SERVICE_NAMES[service]) }))}
                  aria-label={t('语音服务')}
                />
              </label>
              <label className="field">
                <span>{t('API Key')}</span>
                <KeyInput
                  key={`speech-${selected.id}:${selected.service}:${view.revision}`}
                  typed={typed ?? undefined}
                  saved={saved}
                  stored={() => window.tutor.revealKey({ speech: selected.id })}
                  onChange={(value) => {
                    const { [selected.id]: _old, ...rest } = keys
                    onKeys(value === undefined ? rest : { ...rest, [selected.id]: value })
                  }}
                  placeholder={saved ? t('已保存，留空则不修改') : typed === null ? t('保存后将清除已保存的密钥') : t('只保存在系统的凭据管理器里')}
                />
                <small className="muted">
                  {saved && typed === undefined ? t('已保存。密钥保存在系统凭据管理器里，不会写入设置文件。') : t('密钥保存在系统凭据管理器里，不会写入设置文件。')}
                </small>
              </label>
              {selected.service === 'aliyun' ? (
                <TextField
                  label={t('阿里云的服务地址（可不填）')}
                  value={selected.url}
                  placeholder="wss://dashscope.aliyuncs.com/api-ws/v1/inference"
                  onChange={(url) => patch({ url })}
                  note={t('不填就用通用地址。按业务空间区分地址的账号，填控制台给出的那个 wss:// 地址。')}
                />
              ) : selected.service === 'volcengine' ? (
                <TextField
                  label={t('火山引擎的 App ID（新版控制台不用填）')}
                  value={selected.appId}
                  onChange={(appId) => patch({ appId })}
                  note={t('旧版控制台的账号填 App ID，上面的 API Key 一栏填 Access Token。')}
                />
              ) : selected.service === 'elevenlabs' ? (
                <TextField
                  label={t('ElevenLabs 的服务地址（可不填）')}
                  value={selected.url}
                  placeholder="https://api.elevenlabs.io"
                  onChange={(url) => patch({ url })}
                  note={t('不填就用通用地址。数据存放在指定地区的账号，填那个地区的 https:// 地址。')}
                />
              ) : selected.service === 'azure' ? (
                <TextField
                  label={t('Azure 的区域')}
                  value={selected.region}
                  placeholder="eastus"
                  onChange={(region) => patch({ region })}
                  note={t('语音资源所在的区域，按 Azure 门户里的写法填，例如 eastus、westeurope。上面的 API Key 一栏填这个资源的密钥。')}
                />
              ) : (
                <TextField
                  label={t('MiniMax 的服务地址（可不填）')}
                  value={selected.url}
                  placeholder="https://api.minimax.cn"
                  onChange={(url) => patch({ url })}
                  note={t('不填就用国内平台的地址。国际平台的账号填 https://api.minimax.io。')}
                />
              )}
              <label className="check">
                <input type="checkbox" checked={selected.limit !== undefined} onChange={(e) => patch({ limit: e.target.checked ? DEFAULT_LIMIT : undefined })} />
                <span>
                  {withParts(t('限制朗读请求，每分钟最多{n}次'), {
                    n: (
                      <input
                        className="number-input"
                        type="number"
                        min={1}
                        value={selected.limit ?? DEFAULT_LIMIT}
                        disabled={selected.limit === undefined}
                        onChange={(e) => patch({ limit: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                        onBlur={() => patch({ limit: Math.max(1, selected.limit ?? DEFAULT_LIMIT) })}
                        aria-label={t('每分钟的朗读请求数')}
                      />
                    ),
                  })}
                </span>
              </label>
              <small className="muted">{t('语音服务限制了每分钟的请求数时勾选。朗读时一句话是一次请求；到了上限，后面的句子等有了余量再发，不会被拒绝。')}</small>
              <div className="profile-actions">
                {saved && (
                  <button className="link" onClick={() => onKeys({ ...keys, [selected.id]: null })}>
                    {t('清除已保存的密钥')}
                  </button>
                )}
                <button className="link danger" onClick={remove}>
                  {t('删除这组配置')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {speaks && listens && (
        <>
          <div className="field-row">
            <label className="field">
              <span>{t('朗读用的配置')}</span>
              <Select
                value={lesson.speak.account}
                onChange={(account) => {
                  const service = serviceOf(account)
                  if (service) onLesson({ ...lesson, speak: service === speaks ? { ...lesson.speak, account } : { account, model: SPEECH_DEFAULTS[service].speak, voice: SPEECH_DEFAULTS[service].voice } })
                }}
                options={options}
                aria-label={t('朗读用的配置')}
              />
            </label>
            <label className="field">
              <span>{t('听写用的配置')}</span>
              <Select
                value={lesson.listen.account}
                onChange={(account) => {
                  const service = serviceOf(account)
                  if (service) onLesson({ ...lesson, listen: service === listens ? { ...lesson.listen, account } : { account, model: SPEECH_DEFAULTS[service].listen } })
                }}
                options={options}
                aria-label={t('听写用的配置')}
              />
            </label>
          </div>
          <div className="field-row">
            {SPEAK_MODEL[speaks] && <TextField label={t(SPEAK_MODEL[speaks])} value={lesson.speak.model} onChange={(model) => onLesson({ ...lesson, speak: { ...lesson.speak, model } })} />}
            <TextField
              label={t('音色')}
              value={lesson.speak.voice}
              onChange={(voice) => onLesson({ ...lesson, speak: { ...lesson.speak, voice } })}
              note={t(VOICE_NOTE[speaks])}
            />
          </div>
          <TextField
            label={t(LISTEN_MODEL[listens])}
            value={lesson.listen.model}
            onChange={(model) => onLesson({ ...lesson, listen: { ...lesson.listen, model } })}
            note={LISTEN_NOTE[listens] && t(LISTEN_NOTE[listens])}
          />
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
