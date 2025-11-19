
const https = require("https");
const express = require('express');
const cors = require('cors');
const app = express();
const PORT = 3045;
const fs = require("fs");
const sql = require('mssql');

const options = {
  key: fs.readFileSync("api.rotaportasdeaco.com-key.pem"),
  cert: fs.readFileSync("api.rotaportasdeaco.com-crt.pem"),
  ca: fs.readFileSync("api.rotaportasdeaco.com-chain-only.pem"),
};

app.use(cors());
app.use(express.json({ limit: '200mb' }));

// Middleware para tratamento global de erros de deadlock
app.use((error, req, res, next) => {
  if (error.number === 1205 || (error.originalError && error.originalError.number === 1205)) {
    console.error('Deadlock detectado globalmente:', error.message);
    return res.status(503).json({
      error: 'Serviço temporariamente indisponível devido a conflito de recursos', message: 'Tente novamente em alguns segundos', code: 'DEADLOCK_ERROR'
    });
  }
  if (error.code === 'EREQUEST' && error.message.includes('timeout')) {
    console.error('Timeout de consulta detectado:', error.message);
    return res.status(504).json({
      error: 'Timeout na consulta ao banco de dados',message: 'A consulta demorou mais que o esperado. Tente novamente.', code: 'QUERY_TIMEOUT'
    });
  }
  next(error);
});

const dbConfig = {
  user: 'sa',
  password: 'etropus@147258',
  server: '201.48.145.218', // Ex: 'localhost' ou '192.168.0.10'
  database: 'relatorios_leads',
  options: {
    encrypt: false, // true se estiver usando Azure
    trustServerCertificate: true // necessário para conexões locais
  }
};

async function conectarBanco() {
  try {
    await sql.connect(dbConfig);
    console.log('✅ Conectado ao SQL Server');
  } catch (err) {
    console.error('❌ Erro ao conectar ao banco:', err.message);
  }
}
conectarBanco();

// Rota simples
app.get('/', (req, res) => {
  res.send('Servidor Node + SQL Server funcionando');
});

app.get('/leads', async (req, res) => {
  const { vendedor, status, dataInicio, dataFim, telefone, fonte } = req.query;
 
  let datainicio_ajustada, datafim_ajustada;
  if (dataInicio && dataFim) {
    const datasAjustadas = ajustarIntervaloData(dataInicio, dataFim);
    datainicio_ajustada = datasAjustadas.inicio;
    datafim_ajustada = datasAjustadas.fim;
  }

  console.log('Parâmetros recebidos:', datafim_ajustada, datainicio_ajustada, vendedor, status, telefone);
  // Monta o WHERE dinamicamente
  const filtros = [];
  const params = {};

  if (vendedor) {
    filtros.push(`vendedor LIKE @vendedor`);
    params.vendedor = `%${vendedor}%`;
  }

  if (status && status !== 'ALL') {
  filtros.push(`status = @status`);
  params.status = status;
}

  if (telefone) {
    filtros.push(`telefone LIKE @telefone`);
    params.telefone = `%${telefone}%`;
  }

	if(fonte){
		filtros.push(`fonte LIKE @fonte`);
		params.fonte = `%${fonte}%`;
	}

  if (dataInicio && dataFim) {
    filtros.push(`DataPrimeiraMensagem BETWEEN @dataInicio AND @dataFim`);
    params.dataInicio = datainicio_ajustada;
    params.dataFim = datafim_ajustada;
  }

  const whereClause = filtros.length > 0 ? 'WHERE ' + filtros.join(' AND ') : '';

  const query = `
    SELECT *
    FROM WebhookLeads
    ${whereClause}
    ORDER BY DataPrimeiraMensagem DESC
  `;
  
  console.log(query);

  try {
    const request = new sql.Request();
    for (const [key, value] of Object.entries(params)) {
      request.input(key, value);
    }

    const result = await request.query(query);
    res.json(result.recordset);
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

// --- Função utilitária para ajustar as datas ---
function ajustarIntervaloData(dataInicio, dataFim) {
  const inicio = new Date(`${dataInicio}T00:00:00`);
  const fim = new Date(`${dataFim}T23:59:59`);

  // Função que gera data local no formato SQL 'YYYY-MM-DD HH:mm:ss'
  const formatarLocal = (data) => {
    const ano = data.getFullYear();
    const mes = String(data.getMonth() + 1).padStart(2, '0');
    const dia = String(data.getDate()).padStart(2, '0');
    const hora = String(data.getHours()).padStart(2, '0');
    const minuto = String(data.getMinutes()).padStart(2, '0');
    const segundo = String(data.getSeconds()).padStart(2, '0');
    return `${ano}-${mes}-${dia} ${hora}:${minuto}:${segundo}`;
  };

  return {
    inicio: formatarLocal(inicio),
    fim: formatarLocal(fim)
  };
}

app.get('/vendas', async (req, res) => {
  const {
    status,
    cpf_cnpj,
    cliente,
    telefone,
    cidade,
    uf,
    plano,
    categoria,
    os,
    dataInicio,
    dataFim,
    origem,
    vendedor,
    equipe
  } = req.query;
  console.log(req.query);
  let datainicio_ajustada, datafim_ajustada;
  if (dataInicio && dataFim) {
    const datasAjustadas = ajustarIntervaloData(dataInicio, dataFim);
    datainicio_ajustada = datasAjustadas.inicio;
    datafim_ajustada = datasAjustadas.fim;
  }

  const filtros = [];
  const params = {};

  if (status) {
    filtros.push(`status = @status`);
    params.status = status;
  }
  if (cpf_cnpj) {
    filtros.push(`cpf_cnpj LIKE @cpf_cnpj`);
    params.cpf_cnpj = `%${cpf_cnpj}%`;
  }
  if (cliente) {
    filtros.push(`cliente LIKE @cliente`);
    params.cliente = `%${cliente}%`;
  }
  if (telefone) {
    filtros.push(`telefone LIKE @telefone`);
    params.telefone = `%${telefone}%`;
  }
  if (cidade) {
    filtros.push(`cidade LIKE @cidade`);
    params.cidade = `%${cidade}%`;
  }
  if (uf) {
    filtros.push(`uf = @uf`);
    params.uf = uf;
  }
  if (plano) {
    filtros.push(`plano LIKE @plano`);
    params.plano = `%${plano}%`;
  }
  if (categoria) {
    filtros.push(`categoria LIKE @categoria`);
    params.categoria = `%${categoria}%`;
  }
  if (os) {
    filtros.push(`os LIKE @os`);
    params.os = `%${os}%`;
  }
  if (origem) {
    filtros.push(`origem LIKE @origem`);
    params.origem = `%${origem}%`;
  }
  if (vendedor) {
    filtros.push(`vendedor LIKE @vendedor`);
    params.vendedor = `%${vendedor}%`;
  }
  if (equipe) {
    filtros.push(`equipe LIKE @equipe`);
    params.equipe = `%${equipe}%`;
  }
  if (dataInicio && dataFim) {
    filtros.push(`data_efetivacao BETWEEN @dataInicio AND @dataFim`);
    params.dataInicio = datainicio_ajustada;
    params.dataFim = datafim_ajustada;
  }

  const whereClause = filtros.length > 0 ? 'WHERE ' + filtros.join(' AND ') : '';

  const query = `
    SELECT TOP 1000
      Id,
      idvenda,
      status,
      cpf_cnpj,
      cliente,
      data_nascimento,
      rg,
      telefone,
      cep,
      rua,
      numero,
      complemento,
      bairro,
      referencia,
      cidade,
      uf,
      plano,
      observacao,
      categoria,
      valor,
      comissao,
      os,
      data_efetivacao,
      data_instalacao,
      data_instalacao_limite,
      vencimento,
      status_data,
      data_cadastro,
      data_agenda,
      origem,
      vendedor,
      equipe
    FROM [relatorios_leads].[dbo].[Vendas]
    ${whereClause}
    ORDER BY data_efetivacao DESC;
  `;

  console.log('Query Vendas:', query);
  console.log('Parâmetros:', params);

  try {
    const request = new sql.Request();
    for (const [key, value] of Object.entries(params)) {
      // Definir tipos mais precisos para evitar erros de conversão
      if (key === 'dataInicio' || key === 'dataFim') {
        request.input(key, sql.DateTime, value);
      } else {
        request.input(key, sql.VarChar, value);
      }
    }

    const result = await request.query(query);
    res.json(result.recordset);
  } catch (err) {
    res.status(500).json({
      erro: 'Erro ao buscar dados da tabela Vendas',
      detalhes: err.message
    });
  }
});

// 🚀 Inicia o servidor HTTPS
https.createServer(options, app).listen(PORT, () => {
  console.log(`✅ Servidor HTTPS Proxy rodando em: https://localhost:${PORT}`);
});
