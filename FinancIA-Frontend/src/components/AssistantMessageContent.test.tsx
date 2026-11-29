import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AssistantMessageContent } from './AssistantMessageContent'

describe('AssistantMessageContent', () => {
  it('renders standard Markdown formatting for assistant replies', () => {
    const markup = renderToStaticMarkup(
      <AssistantMessageContent content={'## Acciones\n\n- **Reducir** gastos\n- Revisar el presupuesto\n\n---\n\nPrioriza lo urgente.'} />,
    )

    expect(markup).toContain('<h2>Acciones</h2>')
    expect(markup).toContain('<strong>Reducir</strong>')
    expect(markup).toContain('<ul>')
    expect(markup).toContain('<hr/>')
    expect(markup).toContain('<p>Prioriza lo urgente.</p>')
  })

  it('does not render raw HTML from the assistant response', () => {
    const markup = renderToStaticMarkup(
      <AssistantMessageContent content={'<img src=x onerror=alert(1)>'} />,
    )

    expect(markup).not.toContain('<img')
  })
})
