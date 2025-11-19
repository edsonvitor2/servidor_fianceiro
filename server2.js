const https = require("https");
const express = require('express');
const fetch = require('node-fetch');
const cors = require('cors');
const app = express();
const PORT = 3044;
const fs = require("fs");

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
      error: 'Serviço temporariamente indisponível devido a conflito de recursos',
      message: 'Tente novamente em alguns segundos',
      code: 'DEADLOCK_ERROR'
    });
  }
  
  if (error.code === 'EREQUEST' && error.message.includes('timeout')) {
    console.error('Timeout de consulta detectado:', error.message);
    return res.status(504).json({
      error: 'Timeout na consulta ao banco de dados',
      message: 'A consulta demorou mais que o esperado. Tente novamente.',
      code: 'QUERY_TIMEOUT'
    });
  }
  
  next(error);
});

const API_CONFIG = {
  TOKEN: 'ce3520a1-3a5d-46c4-abee-99d0a4cb0555',
  COMPANY_ID: '390',
  API_URL: 'https://sistema.liguetalk.com.br/index.php/API_control/sales_report_v1'
};


// ROTA: Buscar vendas efetivadas para múltiplos company_id, somando os resultados
app.get('/api/vendas/vendas-efetivadas', async (req, res) => {
    const { start_date, end_date, company_id, vero_instances } = req.query;
  
    if (!start_date || !end_date || !company_id) {
      return res.status(400).json({
        error: 'start_date, end_date e company_id são obrigatórios.'
      });
    }
  
    const companyIds = Array.isArray(company_id)
      ? company_id
      : typeof company_id === 'string' && company_id.includes(',')
        ? company_id.split(',').map(id => id.trim())
        : [company_id];
  
        const instanciaParaOrigem = {
          'FACE_MARIA_CLARA': 'FACE_VERO',
          'FACE_VERO_1': 'FACE_VERO',
          'FACE_VERO_2': 'FACE_VERO',
          'FACE_VERO_3': 'FACE_VERO',
          'FACE_VERO_4': 'FACE_VERO',
          'FACE_VERO_5': 'FACE_VERO',
          'SITE_VERO': 'FACE_VERO',
          'FACE_LUCIANO': 'FACE_LUCIANO',
          'FACE_VERO' : 'FACE_VERO',
        };
  
    let origensFiltradas = [];
    if (vero_instances) {
      const instancias = Array.isArray(vero_instances)
        ? vero_instances
        : vero_instances.includes(',')
          ? vero_instances.split(',').map(i => i.trim())
          : [vero_instances];
  
      origensFiltradas = instancias
        .map(inst => instanciaParaOrigem[inst])
        .filter(Boolean);
    }
  
    try {
      const resultados = await Promise.all(companyIds.map(async (id) => {
        const params = new URLSearchParams({
          company_id: id,
          start_date,
          end_date,
          status: '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,346,417,418,419,420,421,422,423,424,425,442,443,461,462,506',
          date_type: '5'
        });
  
        const response = await fetch(`${API_CONFIG.API_URL}?${params.toString()}`, {
          headers: { 'X-LTK-VND': API_CONFIG.TOKEN }
        });
  
        if (!response.ok) throw new Error(await response.text());
        const data = await response.json();
        return data.data || [];
      }));
  
      const vendas = resultados.flat();
  
      // Remove duplicidade por idvenda + categoria
      const vendasSet = new Set();
      const vendasUnicas = [];
      for (const venda of vendas) {
        const id = venda.idvenda?.trim();
        const categoria = venda.vnp_ctg_nome?.trim() || 'SEM_CATEGORIA';
  
        const chave = `${id}-${categoria}`;
        if (!id || vendasSet.has(chave)) continue;
  
        vendasSet.add(chave);
        vendasUnicas.push(venda);
      }
  
      // Filtra por origem se passado, mas opcional
      const vendasFiltradas = origensFiltradas.length > 0
        ? vendasUnicas.filter(v => origensFiltradas.includes(v.vnd_origem))
        : vendasUnicas;
  
      // Monta relatório separado por categoria
      const relatorio = {};
      const resumoPorCategoria = {
        Internet: { total: 0, vendedores: {} },
        Movel: { total: 0, vendedores: {} },
        SEM_CATEGORIA: { total: 0, vendedores: {} }
      };

      for (const venda of vendasFiltradas) {
        const vendedor = venda.usr_nome || venda.vendedor_nome || venda.user_name || 'Desconhecido';
        const status = venda.vns_nome || 'Sem Status';
        const categoria = venda.vnp_ctg_nome?.trim() || 'SEM_CATEGORIA';
  
        // Relatório por vendedor (mantém compatibilidade)
        if (!relatorio[vendedor]) {
          relatorio[vendedor] = {
            total: 0,
            comissao_total: 0,
            categorias: {
              Internet: 0,
              Movel: 0,
              SEM_CATEGORIA: 0
            }
          };
        }
  
        relatorio[vendedor].total += 1;
        relatorio[vendedor][status] = (relatorio[vendedor][status] || 0) + 1;
        relatorio[vendedor].categorias[categoria] = (relatorio[vendedor].categorias[categoria] || 0) + 1;
  
        // Soma comissão apenas para "Concluído"
        if (status === 'Concluído') {
          const comissao = parseFloat(venda.vnp_comissao || '0');
          relatorio[vendedor].comissao_total += comissao;
        }

        // Resumo por categoria
        if (!resumoPorCategoria[categoria]) {
          resumoPorCategoria[categoria] = { total: 0, vendedores: {} };
        }
        
        resumoPorCategoria[categoria].total += 1;
        
        if (!resumoPorCategoria[categoria].vendedores[vendedor]) {
          resumoPorCategoria[categoria].vendedores[vendedor] = 0;
        }
        resumoPorCategoria[categoria].vendedores[vendedor] += 1;
      }
  
      // retorno final com separação por categoria
      res.json({
        vendedores: relatorio,
        resumo_categorias: resumoPorCategoria,
        total_geral: vendasFiltradas.length,
        vendas_detalhadas: vendas
      });
  
    } catch (error) {
      res.status(500).json({
        error: 'Erro ao buscar vendas efetivadas',
        details: error.message
      });
    }
  });
  
app.get('/api/status', async (req, res) => {
  res.json({
    status:'Servidor Ativo'
  });
});

// 🚀 Inicia o servidor HTTPS
https.createServer(options, app).listen(PORT, () => {
  console.log(`✅ Servidor HTTPS Proxy rodando em: https://localhost:${PORT}`);
});
