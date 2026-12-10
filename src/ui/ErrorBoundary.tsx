import React from 'react';

/* Última barreira da UI: um erro de render em qualquer painel não pode deixar a
   janela preta sem explicação. O boundary mantém a shell do Electron viva e
   mostra o erro para diagnóstico; recarregar recria o renderer. */
type Props = { children: React.ReactNode };
type State = { error: Error | null };

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('OctoBase: erro de render isolado pelo ErrorBoundary', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="crash">
        <section className="crash__card" role="alert" aria-live="assertive">
          <span className="crash__eyebrow">OctoBase · erro de interface</span>
          <h1 className="crash__title">A tela encontrou um erro</h1>
          <p className="crash__hint">
            O painel com problema foi isolado para a janela não ficar preta. Recarregue a interface
            para voltar ao estado inicial.
          </p>
          <pre className="crash__detail">{error.stack || error.message}</pre>
          <div className="crash__actions">
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
              Recarregar interface
            </button>
            <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
              Tentar renderizar de novo
            </button>
          </div>
        </section>
      </div>
    );
  }
}
