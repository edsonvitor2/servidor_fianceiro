const https = require("https");
const express = require('express');
const cors = require('cors');
const app = express();
const PORT = 3030;
const fs = require("fs");
const sql = require('mssql');

const options = {
  key: fs.readFileSync("api.rotaportasdeaco.com-key.pem"),
  cert: fs.readFileSync("api.rotaportasdeaco.com-crt.pem"),
  ca: fs.readFileSync("api.rotaportasdeaco.com-chain-only.pem"),
};

app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

global.progressoImportacao = 0;
global.importacaoTotal = 0;
global.importacaoInseridos = 0;

const dbConfig = {
  user: "sa",
  password: "etropus@147258",
  server: "201.48.145.218",
  database: "financeiro",
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

let pool;
async function getPool() {
  if (!pool) pool = await sql.connect(dbConfig);
  return pool;
}

app.post("/api/transacoes", async (req, res) => {
  try {
    const transacoes = req.body;

    if (!Array.isArray(transacoes)) {
      return res.status(400).json({ erro: "O body deve ser um array de transações." });
    }

    const pool = await getPool();

    const BATCH_SIZE = 300;
    const total = transacoes.length;

    global.importacaoTotal = total;
    global.importacaoInseridos = 0;
    global.progressoImportacao = 0;

    // ---- PROCESSAR EM LOTES ----
    for (let i = 0; i < total; i += BATCH_SIZE) {
      const lote = transacoes.slice(i, i + BATCH_SIZE);

      const transaction = pool.transaction();
      await transaction.begin();
      const request = transaction.request();

      try {
        for (const d of lote) {
          const r = transaction.request();

          const codigo = (d.codigo ?? "").toString().trim();
          if (!codigo) continue;

          r.input("codigo", sql.VarChar(200), codigo);
          r.input("empresa", sql.VarChar(200), d.empresa ?? "");
          r.input("descricao", sql.VarChar(500), d.descricao ?? "");
          r.input("tipo", sql.VarChar(100), d.tipo ?? "");
          r.input("observacao", sql.VarChar(500), d.observacao ?? "");
          r.input("parcela", sql.VarChar(100), d.parcela ?? "");
          r.input("prazo", sql.VarChar(100), d.prazo ?? "");
          r.input("central_custo", sql.VarChar(200), d.central_custo ?? "");
          r.input("conta", sql.VarChar(200), d.conta ?? "");
          r.input("situacao", sql.VarChar(100), d.situacao ?? "");
          r.input("data", sql.Date, d.data ?? null);
          r.input("valor", sql.Decimal(18, 8), Number(d.valor ?? 0));
          r.input("observacoes", sql.VarChar(500), d.observacoes ?? "");
          r.input("mes_ano", sql.VarChar(20), d.mes_ano ?? "");
          r.input("anexos", sql.VarChar(1000), d.anexos ?? "");
          r.input("forma_pagamento", sql.VarChar(200), d.forma_pagamento ?? "");
          r.input("numeracao_pagamento", sql.VarChar(200), d.numeracao_pagamento ?? "");
          r.input("despalt", sql.VarChar(200), d.despalt ?? "");
          r.input("vencimento", sql.Date, d.vencimento ?? null);
          r.input("categoria", sql.VarChar(200), d.categoria ?? "");

          const sqlInsert = `
            INSERT INTO transacoes_financeiras (
              id, codigo, empresa, descricao, tipo, observacao, parcela, prazo,
              central_custo, conta, situacao, data, valor, observacoes, mes_ano,
              anexos, forma_pagamento, numeracao_pagamento, despalt, vencimento,
              categoria, created_at, updated_at
            ) VALUES (
              NEWID(), @codigo, @empresa, @descricao, @tipo, @observacao, @parcela,
              @prazo, @central_custo, @conta, @situacao, @data, @valor, @observacoes,
              @mes_ano, @anexos, @forma_pagamento, @numeracao_pagamento, @despalt,
              @vencimento, @categoria, SYSDATETIME(), SYSDATETIME()
            );
          `;

          await r.query(sqlInsert);
        }

        await transaction.commit();

      } catch (err) {
        await transaction.rollback();
        console.log("Erro no lote:", err.message);
      }

      // ---- ATUALIZAR PROGRESSO ----
      global.importacaoInseridos = Math.min(i + BATCH_SIZE, total);
      global.progressoImportacao = Number(
        ((global.importacaoInseridos / total) * 100).toFixed(2)
      );

      console.log(`Progresso: ${global.progressoImportacao}%`);
    }

    res.json({
      status: "ok",
      total,
      mensagem: "Importação iniciada — consulte /api/progresso para acompanhar."
    });

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});


app.get("/api/transacoes/filtro", async (req, res) => {
  try {
    const { data_inicio, data_fim } = req.query;

    // Converte multi filtros
    const tipos = req.query.tipo
      ? req.query.tipo.split(",").map(t => t.trim().toUpperCase())
      : [];

    const centros = req.query.central_custo
      ? req.query.central_custo.split(",").map(c => c.trim())
      : [];

    const categorias = req.query.categoria
      ? req.query.categoria.split(",").map(c => c.trim())
      : [];

    const pool = await getPool();
    const r = pool.request();

    let whereClauses = ["1=1"];

    // Filtro de datas
    if (data_inicio) {
      r.input("data_inicio", sql.Date, data_inicio);
      whereClauses.push("data >= @data_inicio");
    }

    if (data_fim) {
      r.input("data_fim", sql.Date, data_fim);
      whereClauses.push("data <= @data_fim");
    }

    // Filtro de tipo
    if (tipos.length > 0) {
      const tipoParams = tipos.map((t, i) => {
        const name = `tipo${i}`;
        r.input(name, sql.VarChar, t);
        return `tipo = @${name}`;
      });
      whereClauses.push(`(${tipoParams.join(" OR ")})`);
    }

    // Filtro de centro de custo
    if (centros.length > 0) {
      const ccParams = centros.map((c, i) => {
        const name = `cc${i}`;
        r.input(name, sql.VarChar, c);
        return `central_custo = @${name}`;
      });
      whereClauses.push(`(${ccParams.join(" OR ")})`);
    }

    // Filtro de categoria
    if (categorias.length > 0) {
      const catParams = categorias.map((c, i) => {
        const name = `cat${i}`;
        r.input(name, sql.VarChar, c);
        return `categoria = @${name}`;
      });
      whereClauses.push(`(${catParams.join(" OR ")})`);
    }

    const where = whereClauses.join(" AND ");

    const sqlQuery = `
      SELECT *
      FROM transacoes_financeiras
      WHERE ${where}
      ORDER BY data DESC
    `;

    const result = await r.query(sqlQuery);

    res.json({
      total: result.recordset.length,
      dados: result.recordset
    });

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});


app.get("/api/transacoes/filtro/paginado", async (req, res) => {
  try {
    const {
      data_inicio,
      data_fim,
      central_custo,
      tipo,
      categoria,
      page = 1,
      limit = 20
    } = req.query;

    const pageNum = Math.max(parseInt(page), 1);
    const limitNum = Math.max(parseInt(limit), 1);
    const offset = (pageNum - 1) * limitNum;

    const pool = await getPool();

    const r = pool.request();
    const rCount = pool.request();

    let where = "WHERE 1=1";

    // -------------------------------
    // FILTROS DE DATA
    // -------------------------------
    if (data_inicio) {
      r.input("data_inicio", sql.Date, data_inicio);
      rCount.input("data_inicio", sql.Date, data_inicio);
      where += " AND data >= @data_inicio";
    }

    if (data_fim) {
      r.input("data_fim", sql.Date, data_fim);
      rCount.input("data_fim", sql.Date, data_fim);
      where += " AND data <= @data_fim";
    }

    // ===============================================================
    // FUNÇÃO REUTILIZÁVEL PARA FILTROS MULTI-VALOR (IN (...))
    // ===============================================================
    const buildMultiFilter = (campo, valor, request, requestCount) => {
      const lista = valor.split(",").map(s => s.trim());
      const params = lista.map((_, i) => `@${campo}_${i}`).join(",");

      lista.forEach((v, i) => {
        request.input(`${campo}_${i}`, sql.VarChar(200), v);
        requestCount.input(`${campo}_${i}`, sql.VarChar(200), v);
      });

      return ` AND ${campo} IN (${params})`;
    };

    // -------------------------------
    // FILTRO: CENTRAL DE CUSTO
    // -------------------------------
    if (central_custo) {
      where += buildMultiFilter("central_custo", central_custo, r, rCount);
    }

    // -------------------------------
    // FILTRO: TIPO (receita, despesa, ambos)
    // -------------------------------
    if (tipo) {
      where += buildMultiFilter("tipo", tipo, r, rCount);
    }

    // -------------------------------
    // FILTRO: CATEGORIA
    // -------------------------------
    if (categoria) {
      where += buildMultiFilter("categoria", categoria, r, rCount);
    }

    // -------------------------------
    // PAGINAÇÃO
    // -------------------------------
    r.input("limit", sql.Int, limitNum);
    r.input("offset", sql.Int, offset);

    const sqlQuery = `
      SELECT *
      FROM transacoes_financeiras
      ${where}
      ORDER BY data DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;
    `;

    const sqlCount = `
      SELECT COUNT(*) AS total
      FROM transacoes_financeiras
      ${where};
    `;

    // -------------------------------
    // EXECUÇÃO
    // -------------------------------
    const result = await r.query(sqlQuery);
    const totalResult = await rCount.query(sqlCount);

    const total = totalResult.recordset[0].total;
    const totalPaginas = Math.ceil(total / limitNum);

    res.json({
      pagina: pageNum,
      por_pagina: limitNum,
      total_registros: total,
      total_paginas: totalPaginas,
      dados: result.recordset
    });

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

app.get('/api/financeiro/mensal', async (req, res) => {
  try {
    const { inicio, fim } = req.query;

    if (!inicio || !fim) {
      return res.status(400).json({
        erro: "Envie ?inicio=YYYY-MM-DD&fim=YYYY-MM-DD"
      });
    }

    // Converte CSV em arrays
    const tipos = req.query.tipo
      ? req.query.tipo.split(",").map(t => t.trim())
      : [];

    const centros = req.query.central_custo
      ? req.query.central_custo.split(",").map(c => c.trim())
      : [];

    const categorias = req.query.categoria
      ? req.query.categoria.split(",").map(c => c.trim())
      : [];

    const pool = await getPool();
    const r = pool.request();

    // Datas
    r.input("inicio", sql.Date, inicio);
    r.input("fim", sql.Date, fim);

    let where = "data BETWEEN @inicio AND @fim";

    // ==========================================================
    // Função para filtros multi-valor
    // ==========================================================
    const buildMultiFilter = (campo, valores, request) => {
      if (valores.length === 0) return "";

      const params = valores.map((v, i) => {
        const p = `${campo}_${i}`;
        request.input(p, sql.VarChar(200), v);
        return `@${p}`;
      }).join(",");

      return ` AND ${campo} IN (${params})`;
    };

    // tipo (receita, despesa ou ambos)
    where += buildMultiFilter("tipo", tipos, r);

    // central de custo
    where += buildMultiFilter("central_custo", centros, r);

    // categoria
    where += buildMultiFilter("categoria", categorias, r);

    // ==========================================================
    // QUERY FINAL
    const sqlQuery = `
      SELECT
          FORMAT(data, 'yyyy-MM') AS mes,
          SUM(CASE WHEN tipo = 'DESPESA' THEN ABS(valor) ELSE 0 END) AS total_despesas,
          SUM(CASE WHEN tipo = 'RECEITA' THEN ABS(valor) ELSE 0 END) AS total_receitas
      FROM transacoes_financeiras
      WHERE ${where}
      GROUP BY FORMAT(data, 'yyyy-MM')
      ORDER BY mes;
    `;

    const result = await r.query(sqlQuery);

    res.json(result.recordset);

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

app.post("/api/configuracoes", async (req, res) => {
  try {
    const { tipo, valor, descricao } = req.body;

    if (!tipo || !valor) {
      return res.status(400).json({ erro: "tipo e valor são obrigatórios" });
    }

    const pool = await getPool();
    const r = pool.request();

    r.input("tipo", sql.VarChar(50), tipo);
    r.input("valor", sql.VarChar(255), valor);
    r.input("descricao", sql.VarChar(255), descricao || null);

    const result = await r.query(`
      INSERT INTO configuracoes (tipo, valor, descricao)
      VALUES (@tipo, @valor, @descricao);

      SELECT SCOPE_IDENTITY() AS id;
    `);

    res.json({
      id: result.recordset[0].id,
      mensagem: "Configuração inserida com sucesso"
    });

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});


app.get("/api/configuracoes", async (req, res) => {
  try {
    const pool = await getPool();
    const r = pool.request();

    const result = await r.query(`
      SELECT id, tipo, valor, descricao, ativo
      FROM configuracoes
      WHERE ativo = 1
      ORDER BY tipo ASC, valor ASC
    `);

    const agrupado = {};

    for (const item of result.recordset) {
      if (!agrupado[item.tipo]) {
        agrupado[item.tipo] = [];
      }
      agrupado[item.tipo].push({
        id: item.id,
        valor: item.valor,
        descricao: item.descricao
      });
    }

    res.json(agrupado);

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});

app.get("/api/progresso", (req, res) => {
  res.json({
    progresso: global.progressoImportacao,
    inseridos: global.importacaoInseridos,
    total: global.importacaoTotal
  });
});

app.put("/api/transacoes/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { situacao, valor } = req.body;

    if (!id) {
      return res.status(400).json({ erro: "ID é obrigatório." });
    }

    const pool = await getPool();
    const r = pool.request();

    r.input("id", sql.VarChar(100), id);
    r.input("situacao", sql.VarChar(100), situacao ?? null);
    r.input("valor", sql.Decimal(18, 8), valor !== undefined ? Number(valor) : null);

    const resultado = await r.query(`
      UPDATE transacoes_financeiras
      SET 
        situacao = @situacao,
        valor = @valor,
        updated_at = SYSDATETIME()
      WHERE id = @id;
    `);

    if (resultado.rowsAffected[0] === 0) {
      return res.status(404).json({ erro: "Transação não encontrada." });
    }

    res.json({ status: "ok", mensagem: "Transação atualizada com sucesso." });

  } catch (e) {
    res.status(500).json({ erro: e.message });
  }
});


// 🚀 Inicia o servidor HTTPS
https.createServer(options, app).listen(PORT, () => {
  console.log(`✅ Servidor HTTPS Proxy rodando em: https://localhost:${PORT}`);
});
