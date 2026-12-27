CIPHER HEIST: DETECTIVE ARCADE
==============================
Five timed detective cases. Node.js + Express + PostgreSQL + plain HTML/CSS/JS.

HOW TO RUN (Windows)
1. Right-click the zip > Extract All. Open the extracted folder.
2. Double-click  START-GAME.bat
3. The first time, it asks for your PostgreSQL password. Type it and press Enter.
   It then creates the database (cipher_heist_arcade) and all 5 cases by itself.
4. The game opens in your browser (or open http://localhost:3001 in Chrome).
Keep the black window open while you play. Close it to stop the game.

Needs: Node.js and PostgreSQL installed and running.

If the batch file does not work: open the folder in VS Code, open a terminal and run   node server.js

START OVER (wipes all players and scores):   npm run reset

FOR YOUR PROFESSORS  (the database is the core of the project)
- docs/Database_Report.pdf / .docx   full report: ER diagram, schema, normalization, constraints, triggers, views, transactions
- docs/ER_Diagram.png
- sql/01_schema.sql                      tables, keys, constraints, indexes
- sql/02_seed_data.sql                   the five cases
- sql/03_functions_triggers.sql          triggers, functions, stored procedure
- sql/04_views.sql                       3 views
- sql/05_demo_queries.sql                18 demo queries (joins, window functions, CTE, subqueries)
- sql/06_transactions_and_triggers_demo.sql   live demo of triggers, constraints, savepoints, locking
- sql/07_security_roles.sql              limited database user
(01-04 are run automatically by the game; 05-07 are for demonstrating in pgAdmin)
- Triggers score every accusation and keep the leaderboard in sync.
- Views: v_suspect_dossier, v_case_catalog, v_leaderboard (RANK() window function).
- The server owns the clock and the solution; the browser never receives the answer.
