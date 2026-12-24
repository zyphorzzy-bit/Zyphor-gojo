
"use strict";

const express = require("express");
const payments = require("./payments");

const router = express.Router();

const WEBHOOK_PATH = "/a4therpay";
const MAX_BODY_SIZE = "256kb";

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    error: message
  });
}

/*
 * IMPORTANTE:
 * Este endpoint precisa receber o corpo original como Buffer.
 * Não use express.json() antes desta rota.
 */

router.post(
  WEBHOOK_PATH,
  express.raw({
    type: "application/json",
    limit: MAX_BODY_SIZE
  }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body)) {
        return sendError(
          res,
          400,
          "Corpo da requisição inválido."
        );
      }

      if (!req.body.length) {
        return sendError(
          res,
          400,
          "Corpo da requisição vazio."
        );
      }

      const client = req.app.locals.discordClient;

      const result = await payments.processWebhook(
        req.body,
        req.headers,
        client
      );

      return res
        .status(result.status)
        .json(result.body);
    } catch (error) {
      console.error(
        "[GOJO WEBHOOK]",
        error
      );

      return sendError(
        res,
        500,
        "Erro interno ao processar webhook."
      );
    }
  }
);

function createWebhookApp(client) {
  if (!client) {
    throw new Error(
      "O cliente Discord precisa ser informado."
    );
  }

  const app = express();

  app.disable("x-powered-by");

  app.locals.discordClient = client;

  // A rota A4therPay precisa ser montada antes do express.json().
  app.use("/webhooks", router);

  app.use(express.json({
    limit: "100kb"
  }));

  app.get("/health", (req, res) => {
    res.status(200).json({
      success: true,
      service: "ZYPhor Gojo Webhooks",
      status: "online"
    });
  });

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: "Rota não encontrada."
    });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }

    console.error(
      "[GOJO WEBHOOK SERVER]",
      error
    );

    if (error.type === "entity.too.large") {
      return sendError(
        res,
        413,
        "Requisição muito grande."
      );
    }

    return sendError(
      res,
      400,
      "Não foi possível processar a requisição."
    );
  });

  return app;
}

function startWebhookServer(client, port) {
  const app = createWebhookApp(client);

  const selectedPort = Number(
    port || process.env.WEBHOOK_PORT || process.env.PORT
  );

  if (!Number.isInteger(selectedPort) ||
      selectedPort < 1 ||
      selectedPort > 65535) {
    throw new Error("Porta do webhook inválida.");
  }

  return new Promise((resolve, reject) => {
    const server = app.listen(selectedPort, () => {
      console.log(
        `[GOJO WEBHOOK] Servidor iniciado na porta ${selectedPort}.`
      );

      resolve({
        app,
        server,
        port: selectedPort
      });
    });

    server.once("error", reject);
  });
}

module.exports = {
  createWebhookApp,
  startWebhookServer,
  router,
  WEBHOOK_PATH
};
