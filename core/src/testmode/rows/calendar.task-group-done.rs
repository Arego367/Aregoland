// 6659: a group task somebody has done stays for the others, a series keeps its later days, and „Erledigt" deletes neither; its own test records only.
row("calendar.task-group-done", "calendar", &[], &["5.41", "0.1.119"], &["others", "later", "turned", "trash", "leave"], None)
