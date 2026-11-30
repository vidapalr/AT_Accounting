-- 107: the product is now called AbhiCore (was "Abhiram Group Accounting" / AT Accounting).
-- Changes the "Name of this app" brand setting shown in the top bar, the login screen, the phone
-- home-screen name, exports and the authenticator app. Before it is run the old name still shows.
-- Only replaces the old default wording; a company that typed its own app name keeps it.
-- Idempotent: safe to run more than once. No figures or posted entries change.

UPDATE acct_business_settings
   SET setting_value = 'AbhiCore'
 WHERE setting_key = 'brand_app_name'
   AND setting_value IN ('Abhiram Group Accounting', 'AT Accounting', 'Abhiram Accounting');

-- Companies with no app name saved get AbhiCore automatically (code default), so no insert is needed.
