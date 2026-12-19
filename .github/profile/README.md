<p align="center">
  <img width="1600" height="400" alt="readme-banner" src="https://github.com/user-attachments/assets/39cac228-a045-4346-ace1-72122fc7ab49" />
</p>

<h1 align="center">🦁 LioApply</h1>

<p align="center">
  <strong>Agente Autônomo de Carreira Open-Source — Stagehand Browser, Servidor MCP Nativo (20 tools), Classificação Semântica e Currículos ATS em PDF (Typst & WhatsApp)</strong>
</p>

<p align="center">
  <a href="https://github.com/LioApply/LioApply"><img src="https://img.shields.io/badge/Reposit%C3%B3rio-LioApply%2FLioApply-f59e0b?style=flat-square&logo=github" alt="Repository" /></a>
  <a href="https://github.com/LioApply/LioApply#readme"><img src="https://img.shields.io/badge/Documenta%C3%A7%C3%A3o-Quick_Start-10b981?style=flat-square&logo=readthedocs&logoColor=white" alt="Docs" /></a>
  <a href="https://github.com/orgs/LioApply/projects/1"><img src="https://img.shields.io/badge/Roadmap-GitHub_Projects-3b82f6?style=flat-square&logo=github" alt="Roadmap" /></a>
  <a href="https://github.com/LioApply/LioApply/blob/main/LICENSE"><img src="https://img.shields.io/badge/Licen%C3%A7a-AGPL--3.0-a855f7?style=flat-square" alt="License" /></a>
</p>

---

## Sobre o Projeto

O **LioApply v1.0** é um **agente autônomo de carreira 100% Open-Source** construído em **NestJS + TypeScript**, projetado para operar diretamente via **CLI interativa**, **WhatsApp 24/7** ou **MCP (`stdio`)**:

- **🤖 Agente Configurável & Daemon Always-On (`lioapply start`):** Um único processo mantém o webhook do WhatsApp, o dashboard `/board` e o **cron dinâmico de busca agêntica** (`~/.lioapply/config.yaml`) com hot-reload via conversa natural.
- **🌐 Navegador Agêntico (Stagehand) & Safe Login Local:** Busca vagas e prepara candidaturas com proteção anti-SSRF, detecção de CAPTCHA/2FA e *handoff* humano — suas credenciais nunca saem da sua máquina.
- **🔌 Servidor MCP Nativo (`lioapply mcp` — 20 tools):** Construído com `@modelcontextprotocol/sdk` sobre JSON-RPC 2.0 (`stdio`). Atende tanto agentes **com computador próprio** (deduplicação + classificação Jev/LLM para economizar tokens + otimização de CV + funil `~/.lioapply/`) quanto agentes **sem navegador próprio** (tools Stagehand do MCP).
- **🧠 Classificação Semântica Multi-Provider:** Avalia vagas em lote usando **Groq**, **Google Gemini**, **OpenRouter**, **Ollama** local e **TypeSafe Jev** com fallback automático.
- **📄 Currículo ATS Sob Demanda (`/cv` + Typst PDF):** Adapta seu currículo base (`~/.lioapply/cv.yaml`) às palavras-chave da vaga e compila o PDF via **Typst** em milissegundos.

---

## 🔗 Links Rápidos

- 📚 **[Documentação & Guia de Instalação](https://github.com/LioApply/LioApply#readme)**
- 💻 **[Repositório Principal (`LioApply/LioApply`)](https://github.com/LioApply/LioApply)**
- 🗺️ **[Roadmap & Issues (`GitHub Projects`)](https://github.com/orgs/LioApply/projects/1)**
- 🐛 **[Reportar Bug ou Sugerir Feature](https://github.com/LioApply/LioApply/issues)**
