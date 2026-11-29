import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  Bot,
  LoaderCircle,
  MessageSquarePlus,
  Send,
  Sparkles,
  UserRound,
} from 'lucide-react'
import {
  createFinancialConversation,
  getFinancialChatMessages,
  getFinancialChatWebSocketUrl,
  getFinancialConversations,
  getToken,
  type FinancialChatMessage,
  type FinancialConversation,
  type FinancialChatStreamResponse as FinancialChatStreamResponseType,
} from '../api'
import { AssistantMessageContent } from '../components/AssistantMessageContent'

type ChatMessageView = FinancialChatMessage & {
  pending?: boolean
}

type SocketState = {
  conversationId: string
  status: 'connected' | 'disconnected'
}

const suggestedQuestions = [
  '¿Cómo puedo organizar mejor mis gastos?',
  '¿Qué puedo hacer para ahorrar más?',
  'Ayúdame a entender mis hábitos financieros',
]

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudo completar la solicitud.'
}

function formatConversationDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Fecha desconocida'
    : new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function sortChatMessages(items: FinancialChatMessage[]) {
  return [...items].sort(
    (a, b) => new Date(a.creationDate).getTime() - new Date(b.creationDate).getTime(),
  )
}

function parseStreamResponse(data: unknown): FinancialChatStreamResponseType {
  if (typeof data !== 'string') throw new Error('El backend envió una respuesta de chat inválida.')
  const parsed: unknown = JSON.parse(data)
  if (!parsed || typeof parsed !== 'object') throw new Error('El backend envió una respuesta de chat inválida.')

  const response = parsed as Partial<FinancialChatStreamResponseType>
  if (!['START', 'CHUNK', 'COMPLETE', 'ERROR'].includes(response.type ?? '')) {
    throw new Error('El backend envió un evento de chat desconocido.')
  }
  if (typeof response.conversationId !== 'string' && response.type !== 'ERROR') {
    throw new Error('La respuesta del chat no incluye una conversación válida.')
  }

  return {
    type: response.type as FinancialChatStreamResponseType['type'],
    conversationId: typeof response.conversationId === 'string' ? response.conversationId : '',
    messageId: typeof response.messageId === 'string' ? response.messageId : null,
    content: typeof response.content === 'string' ? response.content : null,
    creationDate: typeof response.creationDate === 'string' ? response.creationDate : null,
  }
}

export function AsistenteView() {
  const [conversations, setConversations] = useState<FinancialConversation[]>([])
  const [selectedConversationId, setSelectedConversationId] = useState('')
  const [messages, setMessages] = useState<ChatMessageView[]>([])
  const [draft, setDraft] = useState('')
  const [conversationsLoading, setConversationsLoading] = useState(true)
  const [messagesLoading, setMessagesLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [socketState, setSocketState] = useState<SocketState>({
    conversationId: '',
    status: 'disconnected',
  })
  const socketRef = useRef<WebSocket | null>(null)
  const pendingRequestRef = useRef<{ conversationId: string; assistantMessageId: string } | null>(null)
  const messageListRef = useRef<HTMLDivElement>(null)
  const connected = socketState.conversationId === selectedConversationId && socketState.status === 'connected'
  const connecting = Boolean(selectedConversationId) && socketState.conversationId !== selectedConversationId

  useEffect(() => {
    let cancelled = false
    getFinancialConversations()
      .then((items) => {
        if (cancelled) return
        const ordered = [...items].sort((a, b) => {
          const aDate = new Date(a.updateDate || a.creationDate).getTime()
          const bDate = new Date(b.updateDate || b.creationDate).getTime()
          return bDate - aDate
        })
        setConversations(ordered)
        if (ordered.length > 0) {
          setMessagesLoading(true)
          setSelectedConversationId(ordered[0].id)
        } else {
          setMessagesLoading(false)
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setError(errorMessage(requestError))
          setMessagesLoading(false)
        }
      })
      .finally(() => {
        if (!cancelled) setConversationsLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!selectedConversationId) return

    let cancelled = false
    getFinancialChatMessages(selectedConversationId)
      .then((items) => {
        if (!cancelled) {
          setMessages(sortChatMessages(items))
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) setError(errorMessage(requestError))
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false)
      })
    return () => { cancelled = true }
  }, [selectedConversationId])

  useEffect(() => {
    if (!selectedConversationId) return
    const token = getToken()
    if (!token) return

    let disposed = false
    let reconnectTimeout = 0
    let reconnectAttempt = 0
    let socket: WebSocket | null = null

    const connect = () => {
      if (disposed) return
      const connection = new WebSocket(getFinancialChatWebSocketUrl(token))
      socket = connection
      socketRef.current = connection

      connection.onopen = () => {
        if (disposed) return
        reconnectAttempt = 0
        setSocketState({ conversationId: selectedConversationId, status: 'connected' })
      }

      connection.onmessage = (event) => {
        if (disposed) return
        let response: FinancialChatStreamResponseType
        try {
          response = parseStreamResponse(event.data)
        } catch (parseError) {
          const pending = pendingRequestRef.current
          if (pending) {
            setMessages((current) => current.filter((item) => item.id !== pending.assistantMessageId))
          }
          setError(errorMessage(parseError))
          setSending(false)
          pendingRequestRef.current = null
          return
        }

        const responseConversationId = response.conversationId || selectedConversationId
        if (responseConversationId !== selectedConversationId) return
        const pending = pendingRequestRef.current
        if (!pending || pending.conversationId !== responseConversationId) return

        if (response.type === 'START') {
          setMessages((current) => [
            ...current,
            {
              id: pending.assistantMessageId,
              conversationId: response.conversationId,
              type: 'ASSISTANT',
              content: '',
              creationDate: new Date().toISOString(),
              pending: true,
            },
          ])
          return
        }

        if (response.type === 'CHUNK') {
          const chunk = response.content ?? ''
          setMessages((current) => current.map((item) => item.id === pending.assistantMessageId
            ? { ...item, content: item.content + chunk }
            : item))
          return
        }

        if (response.type === 'COMPLETE') {
          setMessages((current) => current.map((item) => item.id === pending.assistantMessageId
            ? {
              ...item,
              id: response.messageId ?? item.id,
              content: response.content ?? item.content,
              creationDate: response.creationDate ?? item.creationDate,
              pending: false,
            }
            : item))
          pendingRequestRef.current = null
          setSending(false)
          return
        }

        setMessages((current) => current.filter((item) => item.id !== pending.assistantMessageId))
        setError(response.content || 'No se pudo generar una respuesta. Intenta nuevamente.')
        pendingRequestRef.current = null
        setSending(false)
      }

      connection.onerror = () => connection.close()
      connection.onclose = () => {
        if (socketRef.current === connection) socketRef.current = null
        if (disposed) return
        setSocketState({ conversationId: selectedConversationId, status: 'disconnected' })

        const pending = pendingRequestRef.current
        if (pending?.conversationId === selectedConversationId) {
          pendingRequestRef.current = null
          setSending(false)
          setError('Se interrumpió la conexión durante la respuesta. Actualiza el historial antes de volver a enviar.')
          getFinancialChatMessages(selectedConversationId)
            .then((items) => {
              if (!disposed) setMessages(sortChatMessages(items))
            })
            .catch((requestError: unknown) => {
              if (!disposed) setError(errorMessage(requestError))
            })
        }

        const delay = Math.min(1000 * (2 ** reconnectAttempt), 30000)
        reconnectAttempt += 1
        reconnectTimeout = window.setTimeout(connect, delay)
      }
    }

    connect()
    return () => {
      disposed = true
      window.clearTimeout(reconnectTimeout)
      socket?.close()
      if (socketRef.current === socket) socketRef.current = null
    }
  }, [selectedConversationId])

  useEffect(() => {
    const list = messageListRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [messages])

  const selectConversation = (conversationId: string) => {
    if (conversationId === selectedConversationId) return
    setError('')
    setMessages([])
    setMessagesLoading(true)
    setSelectedConversationId(conversationId)
  }

  const startConversation = async () => {
    setCreating(true)
    setError('')
    try {
      const conversation = await createFinancialConversation()
      setConversations((current) => [conversation, ...current.filter((item) => item.id !== conversation.id)])
      setMessages([])
      setMessagesLoading(false)
      setSelectedConversationId(conversation.id)
    } catch (requestError) {
      setError(errorMessage(requestError))
    } finally {
      setCreating(false)
    }
  }

  const sendMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const message = draft.trim()
    const socket = socketRef.current
    if (!message || !selectedConversationId || sending) return
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setError('El chat aún se está conectando. Intenta enviar el mensaje nuevamente en un momento.')
      return
    }

    const assistantMessageId = `pending-${Date.now()}`
    const userMessage: ChatMessageView = {
      id: `local-${Date.now()}`,
      conversationId: selectedConversationId,
      type: 'USER',
      content: message,
      creationDate: new Date().toISOString(),
    }

    setMessages((current) => [...current, userMessage])
    setDraft('')
    setError('')
    setSending(true)
    pendingRequestRef.current = { conversationId: selectedConversationId, assistantMessageId }

    try {
      socket.send(JSON.stringify({ conversationId: selectedConversationId, message }))
    } catch (requestError) {
      pendingRequestRef.current = null
      setSending(false)
      setError(errorMessage(requestError))
    }
  }

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  return (
    <>
      <header className="chat-header">
        <h2>Asistente FinancIA</h2>
        <p>Consulta tus finanzas con ayuda personalizada.</p>
      </header>

      <section className="financial-chat" aria-label="Asistente financiero">
        <aside className="financial-chat-sidebar" aria-label="Conversaciones">
          <button
            className="financial-chat-new"
            type="button"
            onClick={() => void startConversation()}
            disabled={creating || sending}
          >
            {creating ? <LoaderCircle size={17} className="spin" /> : <MessageSquarePlus size={17} />}
            Nueva conversación
          </button>
          <h3>Historial</h3>
          {conversationsLoading && <p className="financial-chat-sidebar-note">Cargando conversaciones…</p>}
          {!conversationsLoading && conversations.length === 0 && (
            <p className="financial-chat-sidebar-note">Tus conversaciones aparecerán aquí.</p>
          )}
          <div className="financial-chat-conversations">
            {conversations.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                className={`financial-chat-conversation ${selectedConversationId === conversation.id ? 'active' : ''}`}
                onClick={() => selectConversation(conversation.id)}
                disabled={sending}
              >
                <strong>{conversation.title || 'Conversación'}</strong>
                <small>{formatConversationDate(conversation.updateDate || conversation.creationDate)}</small>
              </button>
            ))}
          </div>
        </aside>

        <div className="financial-chat-main">
          <div className="financial-chat-status" role="status">
            <span className={`financial-chat-status-dot ${connected ? 'online' : ''}`} />
            {!selectedConversationId
              ? 'Crea una conversación para empezar'
              : connected
                ? 'Conectado al asistente'
                : connecting
                  ? 'Conectando con el asistente…'
                  : 'Reconectando al asistente…'}
          </div>

          <div className="financial-chat-messages" ref={messageListRef} aria-live="polite">
            {!selectedConversationId && !conversationsLoading && (
              <div className="financial-chat-empty">
                <span className="assistant-preview-icon"><Sparkles size={22} /></span>
                <h3>Conversemos sobre tus finanzas</h3>
                <p>Inicia una conversación para recibir orientación basada en tu resumen financiero.</p>
                <button className="primary-button" type="button" onClick={() => void startConversation()} disabled={creating}>
                  <MessageSquarePlus size={17} /> Empezar conversación
                </button>
              </div>
            )}
            {messagesLoading && selectedConversationId && (
              <p className="financial-chat-loading" role="status">Cargando mensajes…</p>
            )}
            {!messagesLoading && selectedConversationId && messages.length === 0 && (
              <div className="financial-chat-empty">
                <span className="assistant-preview-icon"><Sparkles size={22} /></span>
                <h3>¿Qué te gustaría revisar?</h3>
                <p>Puedes elegir una sugerencia o escribir tu propia pregunta.</p>
                <div className="financial-chat-suggestions">
                  {suggestedQuestions.map((question) => (
                    <button type="button" key={question} onClick={() => setDraft(question)}>{question}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message) => (
              <article className={`financial-chat-message ${message.type === 'USER' ? 'from-user' : 'from-assistant'}`} key={message.id}>
                <span className="financial-chat-avatar" aria-hidden="true">
                  {message.type === 'USER' ? <UserRound size={17} /> : <Bot size={17} />}
                </span>
                <div className="financial-chat-message-content">
                  <strong>{message.type === 'USER' ? 'Tú' : 'FinancIA'}</strong>
                  {message.type === 'ASSISTANT' && message.content
                    ? <AssistantMessageContent content={message.content} />
                    : <p>{message.content || (message.pending ? 'Pensando…' : '')}</p>}
                  {message.pending && <span className="financial-chat-typing"><i /><i /><i /></span>}
                </div>
              </article>
            ))}
            {sending && !messages.some((message) => message.pending) && (
              <p className="financial-chat-loading" role="status">Preparando respuesta…</p>
            )}
          </div>

          {error && <div className="financial-chat-error" role="alert">{error}</div>}

          <form className="financial-chat-composer" onSubmit={sendMessage}>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
              placeholder={selectedConversationId ? 'Escribe tu pregunta sobre finanzas…' : 'Primero inicia una conversación'}
              aria-label="Escribe un mensaje para el asistente"
              rows={2}
              disabled={!selectedConversationId || sending || messagesLoading}
            />
            <button type="submit" className="primary-button" disabled={!draft.trim() || !selectedConversationId || sending || messagesLoading || !connected} aria-label="Enviar mensaje">
              {sending ? <LoaderCircle size={18} className="spin" /> : <Send size={18} />}
              <span>Enviar</span>
            </button>
          </form>
          <small className="financial-chat-disclaimer">La respuesta es informativa y no reemplaza asesoría financiera profesional. Enter envía · Shift+Enter agrega una línea.</small>
        </div>
      </section>
    </>
  )
}
