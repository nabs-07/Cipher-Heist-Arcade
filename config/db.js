const { Pool } = require('pg');

// Settings are read at the moment the pool is first used (after .env is loaded / completed).
const pool = new Pool({
    user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'cipher_heist_arcade',
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT) || 5432
});

module.exports = pool;
