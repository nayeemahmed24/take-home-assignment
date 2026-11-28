import express from "express";

const port = Number(process.env.PORT ?? 3001);
const app = express();

// Liveness only. Document endpoints arrive in T8.
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.listen(port, (error) => {
  if (error) throw error;
  console.log(`api listening on ${port}`);
});
