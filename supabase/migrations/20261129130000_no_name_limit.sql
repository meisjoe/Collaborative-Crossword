-- No waiting period between display name changes (each still needs an emailed
-- code). Set name_change_days above 0 to bring a waiting period back.
update app_config set value = '0' where key = 'name_change_days';
