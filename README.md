# IR E-Library (ESUT)

Email and password signup for classmates. One admin account (yours) posts notes (PDF) and assignments per course.

## Deploy on Render
1. Put this folder's files in a new GitHub repository (all files at the top level; there are no folders).
2. On render.com: New > Blueprint > pick your repo > Apply.
3. When asked, enter ADMIN_EMAIL (your email) and ADMIN_PASSWORD (a strong password only you know).
4. Wait for the deploy to finish, open the site link, and log in with those admin details.
5. Share the site link with your classmates. They tap "Sign up".

Notes:
- Free Render web services sleep after inactivity, so the first visit can take about a minute.
- Free Render databases expire after 30 days. Upgrade the database to a paid plan before then, or notes and accounts will be lost.
- To change the admin password later, change ADMIN_PASSWORD in Render and redeploy.
