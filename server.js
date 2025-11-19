const https = require("https");
const fs = require("fs");
const express = require("express");
const fetch = require("node-fetch");
const cors = require("cors");

const app = express();
const PORT = 8086;

// 🔐 Configuração HTTPS
const options = {
  key: fs.readFileSync("api.rotaportasdeaco.com-key.pem"),
  cert: fs.readFileSync("api.rotaportasdeaco.com-crt.pem"),
  ca: fs.readFileSync("api.rotaportasdeaco.com-chain-only.pem"),
};

// ⚙️ Middlewares
app.use(cors());
app.use(express.json());

// ⚠️ Rota local de teste `/status` foi removida.

// 🔁 Proxy reverso (encaminha TUDO para o servidor HTTP)
// A função app.use() será executada para *todas* as requisições.
app.use(async (req, res) => { // Removido 'next' pois essa função encerra o ciclo
  // ⬇️ Novo destino: servidor HTTP
  const targetUrl = `http://201.48.145.218:3020${req.originalUrl}`;
  console.log(`[Proxy] ${req.method} → ${targetUrl}`);

  try {
    // Determina o corpo da requisição
    const requestBody = ["GET", "HEAD"].includes(req.method)
      ? undefined
      : JSON.stringify(req.body);

    const response = await fetch(targetUrl, {
      method: req.method,
      headers: req.headers,
      body: requestBody,
      // Desativa a compressão do fetch para evitar problemas com corpo vazio/JSON
      compress: false, 
    });

    // Lê o corpo da resposta do servidor de destino
    const body = await response.text();
    console.log(`[Proxy] Resposta ${response.status} de ${targetUrl}`);

    // Configura os cabeçalhos da resposta para o cliente
    const responseHeaders = {
      // Pega o Content-Type original ou define como JSON
      "Content-Type": response.headers.get("content-type") || "application/json",
      // Mantém o CORS liberado, se necessário
      "Access-Control-Allow-Origin": "*",
    };
    
    // Repassa a resposta para o cliente
    res
      .status(response.status)
      .set(responseHeaders)
      .send(body);
  } catch (err) {
    console.error(`[Erro no proxy para ${targetUrl}]:`, err.message);
    res.status(502).json({ 
        error: "Erro de Proxy Reversível (Bad Gateway)",
        details: err.message 
    });
  }
});

// 🚀 Inicia o servidor HTTPS
https.createServer(options, app).listen(PORT, () => {
  console.log(`✅ Servidor HTTPS Proxy rodando em: https://localhost:${PORT}`);
});
