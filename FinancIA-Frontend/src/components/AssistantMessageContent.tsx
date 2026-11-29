import ReactMarkdown from 'react-markdown'

export function AssistantMessageContent({ content }: { content: string }) {
  return (
    <div className="financial-chat-markdown">
      <ReactMarkdown>{content}</ReactMarkdown>
    </div>
  )
}
